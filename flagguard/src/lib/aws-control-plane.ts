import {
  CloudWatchClient,
  DeleteAlarmsCommand,
  DescribeAlarmsCommand,
  GetMetricStatisticsCommand,
  PutMetricAlarmCommand,
} from '@aws-sdk/client-cloudwatch';
import { DynamoDBClient, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { DescribeServicesCommand, ECSClient, ListClustersCommand, ListServicesCommand } from '@aws-sdk/client-ecs';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { GetFunctionUrlConfigCommand, LambdaClient, ListFunctionsCommand } from '@aws-sdk/client-lambda';
import {
  CreateTopicCommand,
  ListSubscriptionsByTopicCommand,
  SNSClient,
  SubscribeCommand,
} from '@aws-sdk/client-sns';
import { getAlertSecret } from './security';
import type { AwsAlarmBinding, AwsConfigState, AwsWorkload, FlagStateSummary, MetricSample } from './types';

function getRegion(aws: AwsConfigState): string {
  return aws.region || process.env.AWS_REGION || 'ap-south-1';
}

export async function syncFlagsToDynamoEdge(
  aws: AwsConfigState,
  envKey: string,
  flags: FlagStateSummary[]
): Promise<number> {
  if (!aws.enabled || !aws.dynamoTable || !envKey || flags.length === 0) return 0;

  const client = new DynamoDBClient({ region: getRegion(aws) });
  const now = new Date().toISOString();

  await Promise.all(
    flags.map((f) =>
      client.send(
        new PutItemCommand({
          TableName: aws.dynamoTable,
          Item: {
            env_key: { S: envKey },
            feature_name: { S: f.name },
            enabled: { BOOL: f.enabled },
            feature_value: { S: f.value !== null && f.value !== undefined ? String(f.value) : '' },
            updated_at: { S: now },
          },
        })
      )
    )
  );

  aws.lastEdgeSyncAt = now;
  aws.edgeSyncedCount = flags.length;
  return flags.length;
}

export async function readDynamoEdgeItems(aws: AwsConfigState, envKey: string): Promise<Array<{
  featureName: string;
  enabled: boolean;
  updatedAt: string;
}>> {
  if (!aws.enabled || !aws.dynamoTable || !envKey) return [];
  const client = new DynamoDBClient({ region: getRegion(aws) });
  const res = await client.send(
    new QueryCommand({
      TableName: aws.dynamoTable,
      KeyConditionExpression: 'env_key = :ek',
      ExpressionAttributeValues: { ':ek': { S: envKey } },
    })
  );
  return (res.Items || []).map((item) => ({
    featureName: item.feature_name?.S || '',
    enabled: Boolean(item.enabled?.BOOL),
    updatedAt: item.updated_at?.S || '',
  }));
}

export async function publishEventBridgeAudit(
  aws: AwsConfigState,
  detailType: string,
  detail: Record<string, unknown>
): Promise<boolean> {
  if (!aws.enabled || !aws.eventBusName) return false;
  try {
    const client = new EventBridgeClient({ region: getRegion(aws) });
    await client.send(
      new PutEventsCommand({
        Entries: [
          {
            EventBusName: aws.eventBusName,
            Source: 'flagguard.control-plane',
            DetailType: detailType,
            Detail: JSON.stringify({ ...detail, timestamp: new Date().toISOString() }),
          },
        ],
      })
    );
    return true;
  } catch {
    return false;
  }
}

export async function discoverAwsWorkloads(aws: AwsConfigState): Promise<{
  workloads: AwsWorkload[];
  alarms: Record<string, string>;
}> {
  const region = getRegion(aws);
  const lmbClient = new LambdaClient({ region });
  const ecsClient = new ECSClient({ region });
  const cwClient = new CloudWatchClient({ region });

  const workloads: AwsWorkload[] = [];

  // 1. Discover AWS Lambda functions
  const fnRes = await lmbClient.send(new ListFunctionsCommand({ MaxItems: 25 })).catch(() => ({ Functions: [] }));
  for (const fn of fnRes.Functions || []) {
    if (!fn.FunctionName || !fn.FunctionArn) continue;
    let functionUrl: string | undefined;
    try {
      const urlCfg = await lmbClient.send(new GetFunctionUrlConfigCommand({ FunctionName: fn.FunctionName }));
      functionUrl = urlCfg.FunctionUrl;
    } catch {
      functionUrl = undefined;
    }
    workloads.push({
      kind: 'lambda',
      name: fn.FunctionName,
      arn: fn.FunctionArn,
      runtimeOrStatus: fn.Runtime || 'nodejs',
      functionUrl,
    });
  }

  // 2. Discover AWS ECS clusters & services
  const clustersRes = await ecsClient.send(new ListClustersCommand({ maxResults: 10 })).catch(() => ({ clusterArns: [] }));
  for (const clusterArn of clustersRes.clusterArns || []) {
    const svcList = await ecsClient.send(new ListServicesCommand({ cluster: clusterArn, maxResults: 20 })).catch(() => ({ serviceArns: [] }));
    if (svcList.serviceArns && svcList.serviceArns.length > 0) {
      const desc = await ecsClient.send(
        new DescribeServicesCommand({ cluster: clusterArn, services: svcList.serviceArns })
      ).catch(() => ({ services: [] }));
      for (const s of desc.services || []) {
        if (!s.serviceName || !s.serviceArn) continue;
        workloads.push({
          kind: 'ecs',
          name: s.serviceName,
          arn: s.serviceArn,
          runtimeOrStatus: `${s.status || 'ACTIVE'} (${s.runningCount ?? 0}/${s.desiredCount ?? 0})`,
        });
      }
    }
  }

  // 3. Describe FlagGuard CloudWatch Alarms
  const alarms: Record<string, string> = {};
  const alarmRes = await cwClient
    .send(new DescribeAlarmsCommand({ AlarmNamePrefix: 'flagguard-' }))
    .catch(() => ({ MetricAlarms: [] }));
  for (const a of alarmRes.MetricAlarms || []) {
    if (a.AlarmName) alarms[a.AlarmName] = a.StateValue || 'OK';
  }

  aws.discoveredWorkloads = workloads;
  for (const b of aws.bindings) {
    if (alarms[b.alarmName]) {
      b.alarmState = alarms[b.alarmName];
    }
  }

  return { workloads, alarms };
}

export async function provisionCloudWatchAlarmAndSns(
  aws: AwsConfigState,
  params: {
    featureName: string;
    workloadKind: 'lambda' | 'ecs';
    workloadName: string;
    thresholdPct: number;
    metricMode?: 'flagguard_custom' | 'aws_native';
  }
): Promise<AwsAlarmBinding> {
  const region = getRegion(aws);
  const sns = new SNSClient({ region });
  const cw = new CloudWatchClient({ region });
  const metricMode = params.metricMode || 'flagguard_custom';

  // 1. Ensure SNS Topic exists
  let topicArn = aws.snsTopicArn;
  if (!topicArn) {
    const topicRes = await sns.send(new CreateTopicCommand({ Name: 'flagguard-rollbacks' }));
    topicArn = topicRes.TopicArn || '';
    aws.snsTopicArn = topicArn;
  }

  // 2. Ensure FlagGuard webhook is subscribed to SNS Topic (if public URL configured)
  if (topicArn && aws.flagguardPublicUrl) {
    const alertSecret = getAlertSecret();
    const endpoint = `${aws.flagguardPublicUrl.replace(/\/$/, '')}/api/webhooks/alert?flag=${encodeURIComponent(
      params.featureName
    )}${alertSecret ? `&secret=${encodeURIComponent(alertSecret)}` : ''}`;

    const existingSubs = await sns.send(new ListSubscriptionsByTopicCommand({ TopicArn: topicArn })).catch(() => ({
      Subscriptions: [],
    }));
    const baseWebhookPrefix = `${aws.flagguardPublicUrl.replace(/\/$/, '')}/api/webhooks/alert`;
    const alreadySubscribed = (existingSubs.Subscriptions || []).some(
      (sub) => sub.Endpoint?.startsWith(baseWebhookPrefix) && sub.Endpoint?.includes(`flag=${params.featureName}`)
    );

    if (!alreadySubscribed) {
      const protocol = endpoint.startsWith('https://') ? 'https' : 'http';
      await sns.send(
        new SubscribeCommand({
          TopicArn: topicArn,
          Protocol: protocol,
          Endpoint: endpoint,
        })
      );
    }
  }

  // 3. Provision CloudWatch Alarm -> SNS Action (supports both FlagGuard high-res and native AWS metrics)
  const alarmName = `flagguard-${params.featureName}-${params.workloadName}`.slice(0, 128);
  if (params.workloadKind === 'lambda') {
    if (metricMode === 'aws_native') {
      await cw.send(
        new PutMetricAlarmCommand({
          AlarmName: alarmName,
          AlarmDescription: `FlagGuard automated rollback alarm for Flagsmith flag "${params.featureName}" on AWS/Lambda "${params.workloadName}"`,
          Namespace: 'AWS/Lambda',
          MetricName: 'Errors',
          Dimensions: [{ Name: 'FunctionName', Value: params.workloadName }],
          Statistic: 'Sum',
          Period: 60,
          EvaluationPeriods: 1,
          Threshold: Math.max(1, params.thresholdPct),
          ComparisonOperator: 'GreaterThanThreshold',
          TreatMissingData: 'notBreaching',
          AlarmActions: topicArn ? [topicArn] : [],
        })
      );
    } else {
      await cw.send(
        new PutMetricAlarmCommand({
          AlarmName: alarmName,
          AlarmDescription: `FlagGuard automated rollback alarm for Flagsmith flag "${params.featureName}" on Lambda "${params.workloadName}"`,
          Namespace: 'FlagGuard/Workloads',
          MetricName: 'CheckoutErrorRate',
          Dimensions: [{ Name: 'FunctionName', Value: params.workloadName }],
          Statistic: 'Average',
          Period: 10,
          EvaluationPeriods: 1,
          Threshold: params.thresholdPct,
          ComparisonOperator: 'GreaterThanThreshold',
          TreatMissingData: 'notBreaching',
          AlarmActions: topicArn ? [topicArn] : [],
        })
      );
    }
  } else {
    await cw.send(
      new PutMetricAlarmCommand({
        AlarmName: alarmName,
        AlarmDescription: `FlagGuard automated rollback alarm for Flagsmith flag "${params.featureName}" on ECS "${params.workloadName}"`,
        Namespace: 'AWS/ECS',
        MetricName: 'CPUUtilization',
        Dimensions: [{ Name: 'ServiceName', Value: params.workloadName }],
        Statistic: 'Average',
        Period: 60,
        EvaluationPeriods: 1,
        Threshold: 85,
        ComparisonOperator: 'GreaterThanThreshold',
        TreatMissingData: 'notBreaching',
        AlarmActions: topicArn ? [topicArn] : [],
      })
    );
  }

  await publishEventBridgeAudit(aws, 'AlarmProvisioned', {
    featureName: params.featureName,
    workloadKind: params.workloadKind,
    workloadName: params.workloadName,
    alarmName,
    metricMode,
    thresholdPct: params.thresholdPct,
  });

  return {
    id: `aws_${Date.now()}`,
    featureName: params.featureName,
    workloadKind: params.workloadKind,
    workloadName: params.workloadName,
    alarmName,
    thresholdPct: params.thresholdPct,
    snsTopicArn: topicArn,
    alarmState: 'OK',
    metricMode,
    createdAt: new Date().toISOString(),
  };
}

export async function deleteCloudWatchAlarm(aws: AwsConfigState, alarmName: string): Promise<void> {
  const cw = new CloudWatchClient({ region: getRegion(aws) });
  await cw.send(new DeleteAlarmsCommand({ AlarmNames: [alarmName] })).catch(() => null);
}

export async function collectCloudWatchWorkloadMetrics(
  aws: AwsConfigState,
  functionName: string
): Promise<MetricSample> {
  const cw = new CloudWatchClient({ region: getRegion(aws) });
  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - 2 * 60 * 1000);

  const [errRes, latRes] = await Promise.all([
    cw.send(
      new GetMetricStatisticsCommand({
        Namespace: 'FlagGuard/Workloads',
        MetricName: 'CheckoutErrorRate',
        Dimensions: [{ Name: 'FunctionName', Value: functionName }],
        StartTime: startTime,
        EndTime: endTime,
        Period: 10,
        Statistics: ['Average', 'SampleCount'],
      })
    ),
    cw.send(
      new GetMetricStatisticsCommand({
        Namespace: 'FlagGuard/Workloads',
        MetricName: 'CheckoutLatencyMs',
        Dimensions: [{ Name: 'FunctionName', Value: functionName }],
        StartTime: startTime,
        EndTime: endTime,
        Period: 10,
        Statistics: ['Average', 'Maximum'],
      })
    ),
  ]);

  const latestErr = errRes.Datapoints?.sort((a, b) => (b.Timestamp?.getTime() || 0) - (a.Timestamp?.getTime() || 0))[0];
  const latestLat = latRes.Datapoints?.sort((a, b) => (b.Timestamp?.getTime() || 0) - (a.Timestamp?.getTime() || 0))[0];
  const count = Math.round(latestErr?.SampleCount ?? 0);
  const errPct = Number((latestErr?.Average ?? 0).toFixed(2));

  return {
    timestamp: new Date().toISOString(),
    errorRatePct: errPct,
    p95LatencyMs: Number((latestLat?.Maximum ?? latestLat?.Average ?? 0).toFixed(1)),
    avgLatencyMs: Number((latestLat?.Average ?? 0).toFixed(1)),
    totalRequests: count,
    errors5xx: Math.round((errPct / 100) * count),
    source: 'cloudwatch',
  };
}
