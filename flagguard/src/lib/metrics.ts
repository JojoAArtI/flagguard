import { CloudWatchClient, GetMetricStatisticsCommand } from '@aws-sdk/client-cloudwatch';
import { collectCloudWatchWorkloadMetrics } from './aws-control-plane';
import { parseHttpJsonSample, parsePrometheusSample } from './metrics-parser';
import type { AwsConfigState, MetricSample, MetricSourceConfig } from './types';

export {
  parseHttpJsonSample,
  parsePrometheusCohorts,
  parsePrometheusSample,
  parsePrometheusValue,
} from './metrics-parser';

async function collectHttpJson(cfg: MetricSourceConfig): Promise<MetricSample> {
  const res = await fetch(cfg.endpointUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`HTTP metrics endpoint returned ${res.status}`);
  }
  const data = (await res.json()) as Record<string, unknown>;
  return parseHttpJsonSample(data);
}

async function collectPrometheus(cfg: MetricSourceConfig): Promise<MetricSample> {
  const res = await fetch(cfg.endpointUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Prometheus metrics endpoint returned ${res.status}`);
  }
  const text = await res.text();
  return parsePrometheusSample(text, cfg);
}

async function collectCloudWatch(cfg: MetricSourceConfig, aws?: AwsConfigState): Promise<MetricSample> {
  if (aws?.enabled) {
    const boundLambda = aws.bindings.find((b) => b.workloadKind === 'lambda')?.workloadName || 'flagshop-checkout-prod';
    if (!cfg.cloudWatchNamespace || cfg.cloudWatchNamespace === 'FlagGuard/Workloads') {
      return collectCloudWatchWorkloadMetrics(aws, boundLambda);
    }
  }

  const client = new CloudWatchClient({ region: cfg.awsRegion || aws?.region || 'ap-south-1' });
  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - 5 * 60 * 1000);

  const [errRes, latRes] = await Promise.all([
    client.send(
      new GetMetricStatisticsCommand({
        Namespace: cfg.cloudWatchNamespace || 'FlagGuard/Workloads',
        MetricName: cfg.cloudWatchErrorMetric || 'CheckoutErrorRate',
        StartTime: startTime,
        EndTime: endTime,
        Period: 60,
        Statistics: ['Average', 'SampleCount'],
      })
    ),
    client.send(
      new GetMetricStatisticsCommand({
        Namespace: cfg.cloudWatchNamespace || 'FlagGuard/Workloads',
        MetricName: cfg.cloudWatchLatencyMetric || 'CheckoutLatencyMs',
        StartTime: startTime,
        EndTime: endTime,
        Period: 60,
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

export async function collectTelemetry(cfg: MetricSourceConfig, aws?: AwsConfigState): Promise<MetricSample> {
  switch (cfg.type) {
    case 'prometheus':
      return collectPrometheus(cfg);
    case 'cloudwatch':
      return collectCloudWatch(cfg, aws);
    case 'http_json':
    default:
      return collectHttpJson(cfg);
  }
}
