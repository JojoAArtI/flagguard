import { NextResponse } from 'next/server';
import {
  deleteCloudWatchAlarm,
  discoverAwsWorkloads,
  provisionCloudWatchAlarmAndSns,
  publishEventBridgeAudit,
  readDynamoEdgeItems,
  syncFlagsToDynamoEdge,
} from '@/lib/aws-control-plane';
import { fetchEnvironmentFlags } from '@/lib/flagsmith-admin';
import { isAuthenticatedRequest } from '@/lib/security';
import { getState, saveState } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const state = getState();
  if (!state.aws.enabled) {
    return NextResponse.json({ enabled: false, workloads: [], alarms: {}, edgeItems: [] });
  }

  const [discovery, edgeItems] = await Promise.all([
    discoverAwsWorkloads(state.aws),
    readDynamoEdgeItems(state.aws, state.connection.environmentApiKey).catch(() => []),
  ]);
  saveState();

  return NextResponse.json({
    enabled: true,
    aws: state.aws,
    workloads: discovery.workloads,
    alarms: discovery.alarms,
    edgeItems,
  });
}

export async function POST(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const state = getState();
  const body = (await req.json()) as {
    action?: 'bind' | 'unbind' | 'sync_edge' | 'invoke_lambda' | 'discover';
    featureName?: string;
    workloadKind?: 'lambda' | 'ecs';
    workloadName?: string;
    thresholdPct?: number;
    metricMode?: 'flagguard_custom' | 'aws_native';
    alarmName?: string;
  };

  if (!state.aws.enabled) {
    return NextResponse.json({ error: 'AWS Control Plane is not enabled in this environment' }, { status: 400 });
  }

  try {
    if (body.action === 'discover') {
      const discovery = await discoverAwsWorkloads(state.aws);
      saveState();
      return NextResponse.json({ ok: true, workloads: discovery.workloads, alarms: discovery.alarms });
    }

    if (body.action === 'sync_edge') {
      const liveFlags = await fetchEnvironmentFlags(state.connection);
      state.flags = liveFlags;
      const count = await syncFlagsToDynamoEdge(state.aws, state.connection.environmentApiKey, liveFlags);
      await publishEventBridgeAudit(state.aws, 'EdgeCacheSynced', {
        environment: state.connection.environmentName,
        syncedFlags: count,
      });
      state.events.unshift({
        id: `evt_${Date.now()}`,
        timestamp: new Date().toISOString(),
        type: 'AWS_EDGE_SYNC',
        featureName: 'all',
        message: `Synced ${count} Flagsmith flags to AWS DynamoDB (${state.aws.dynamoTable})`,
        actor: 'aws-edge-sync',
      });
      saveState();
      return NextResponse.json({ ok: true, synced: count, lastEdgeSyncAt: state.aws.lastEdgeSyncAt });
    }

    if (body.action === 'bind') {
      if (!body.featureName || !body.workloadName || !body.workloadKind) {
        return NextResponse.json({ error: 'featureName, workloadKind, and workloadName are required' }, { status: 400 });
      }
      const thresholdPct = Math.min(100, Math.max(1, Number(body.thresholdPct ?? 5)));
      const binding = await provisionCloudWatchAlarmAndSns(state.aws, {
        featureName: body.featureName,
        workloadKind: body.workloadKind,
        workloadName: body.workloadName,
        thresholdPct,
        metricMode: body.metricMode,
      });
      state.aws.bindings = state.aws.bindings.filter((b) => b.alarmName !== binding.alarmName);
      state.aws.bindings.push(binding);

      state.events.unshift({
        id: `evt_${Date.now()}`,
        timestamp: binding.createdAt,
        type: 'AWS_ALARM_PROVISIONED',
        featureName: body.featureName,
        message: `Provisioned CloudWatch Alarm "${binding.alarmName}" (${binding.metricMode}) -> SNS rollback for ${body.workloadKind.toUpperCase()} "${body.workloadName}"`,
        actor: 'aws-control-plane',
      });
      saveState();
      return NextResponse.json({ ok: true, binding });
    }

    if (body.action === 'unbind' && body.alarmName) {
      await deleteCloudWatchAlarm(state.aws, body.alarmName);
      state.aws.bindings = state.aws.bindings.filter((b) => b.alarmName !== body.alarmName);
      saveState();
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'invoke_lambda') {
      if (!state.aws.lambdaUrl) {
        return NextResponse.json({ error: 'No Lambda Function URL configured' }, { status: 400 });
      }
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          fetch(state.aws.lambdaUrl, { cache: 'no-store' }).then((r) => r.json()).catch(() => null)
        )
      );
      const valid = results.filter(Boolean);
      if (valid[0]) {
        state.aws.lastLambdaReadMs = valid[0].edgeCacheReadMs ?? null;
        state.aws.lastLambdaSource = valid[0].flagSource ?? null;
      }
      saveState();
      return NextResponse.json({ ok: true, count: valid.length, sample: valid[0] || null });
    }

    return NextResponse.json({ error: 'Unknown AWS action' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'AWS operation failed' },
      { status: 500 }
    );
  }
}
