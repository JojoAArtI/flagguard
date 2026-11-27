import type { CohortMetricSlice, MetricSample, MetricSourceConfig } from './types';

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parsePrometheusValue(body: string, metricName: string): number {
  const regex = new RegExp(`^${escapeRegExp(metricName)}(?:\\{[^}]*\\})?\\s+([0-9eE.+\\-]+)`, 'm');
  const match = body.match(regex);
  return match ? Number(match[1]) : 0;
}

function parsePromLabels(rawLabels: string): Record<string, string> {
  const labels: Record<string, string> = {};
  const labelRegex = /([a-zA-Z_][a-zA-Z0-9_]*)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = labelRegex.exec(rawLabels)) !== null) {
    labels[m[1]] = m[2];
  }
  return labels;
}

export function parsePrometheusCohorts(body: string): Record<string, CohortMetricSlice> | undefined {
  const cohorts: Record<string, CohortMetricSlice> = {};
  const metricPatterns: Array<{
    prefix: string;
    field: keyof Pick<CohortMetricSlice, 'errorRatePct' | 'p95LatencyMs' | 'requests' | 'errors5xx' | 'avgLatencyMs'>;
  }> = [
    { prefix: 'flagguard_flag_error_rate_pct', field: 'errorRatePct' },
    { prefix: 'flagguard_flag_latency_p95_ms', field: 'p95LatencyMs' },
    { prefix: 'flagguard_flag_latency_avg_ms', field: 'avgLatencyMs' },
    { prefix: 'flagguard_flag_requests_total', field: 'requests' },
    { prefix: 'flagguard_flag_errors_5xx_total', field: 'errors5xx' },
  ];

  for (const { prefix, field } of metricPatterns) {
    const lineRegex = new RegExp(`^${escapeRegExp(prefix)}\\{([^}]+)\\}\\s+([0-9eE.+\\-]+)`, 'gm');
    let match: RegExpExecArray | null;
    while ((match = lineRegex.exec(body)) !== null) {
      const labels = parsePromLabels(match[1]);
      const flagName = labels.flag;
      const variant = labels.variant || 'true';
      if (!flagName) continue;
      const key = `${flagName}:${variant}`;
      if (!cohorts[key]) {
        cohorts[key] = {
          key,
          flagName,
          variant,
          requests: 0,
          errors5xx: 0,
          errorRatePct: 0,
          p95LatencyMs: 0,
          avgLatencyMs: 0,
        };
      }
      cohorts[key][field] = Number(match[2]);
    }
  }

  return Object.keys(cohorts).length > 0 ? cohorts : undefined;
}

export function parseHttpJsonSample(
  data: Record<string, unknown>,
  timestamp = new Date().toISOString()
): MetricSample {
  let cohorts: Record<string, CohortMetricSlice> | undefined;
  if (data.cohorts && typeof data.cohorts === 'object' && !Array.isArray(data.cohorts)) {
    cohorts = {};
    for (const [key, rawSlice] of Object.entries(data.cohorts as Record<string, Record<string, unknown>>)) {
      if (!rawSlice || typeof rawSlice !== 'object') continue;
      const [fallbackFlag, fallbackVariant = 'true'] = key.split(':');
      const flagName = String(rawSlice.flagName ?? fallbackFlag ?? '');
      if (!flagName) continue;
      const variant = String(rawSlice.variant ?? fallbackVariant);
      cohorts[key] = {
        key,
        flagName,
        variant,
        requests: Number(rawSlice.requests ?? rawSlice.totalRequests ?? 0),
        errors5xx: Number(rawSlice.errors5xx ?? 0),
        errorRatePct: Number(rawSlice.errorRatePct ?? 0),
        p95LatencyMs: Number(rawSlice.p95LatencyMs ?? 0),
        avgLatencyMs: Number(rawSlice.avgLatencyMs ?? 0),
      };
    }
    if (Object.keys(cohorts).length === 0) cohorts = undefined;
  }

  return {
    timestamp,
    errorRatePct: Number(data.errorRatePct ?? data.error_rate_pct ?? 0),
    p95LatencyMs: Number(data.p95LatencyMs ?? data.p95_latency_ms ?? 0),
    avgLatencyMs: Number(data.avgLatencyMs ?? data.avg_latency_ms ?? 0),
    totalRequests: Number(data.totalRequests ?? data.total_requests ?? 0),
    errors5xx: Number(data.errors5xx ?? data.errors_5xx ?? 0),
    source: 'http_json',
    cohorts,
  };
}

export function parsePrometheusSample(
  text: string,
  cfg?: MetricSourceConfig,
  timestamp = new Date().toISOString()
): MetricSample {
  const errName = cfg?.promErrorMetric?.trim() || 'flagshop_error_rate_pct';
  const latName = cfg?.promLatencyMetric?.trim() || 'flagshop_latency_p95_ms';
  const reqName = cfg?.promRequestsMetric?.trim() || 'flagshop_requests_total';
  const errCntName = cfg?.promErrorsCountMetric?.trim() || 'flagshop_errors_5xx_total';

  const errorRatePct =
    parsePrometheusValue(text, errName) ||
    parsePrometheusValue(text, 'flagguard_error_rate_pct');
  const p95LatencyMs =
    parsePrometheusValue(text, latName) ||
    parsePrometheusValue(text, 'flagguard_latency_p95_ms');
  const totalRequests =
    parsePrometheusValue(text, reqName) ||
    parsePrometheusValue(text, 'flagguard_requests_total');
  const errors5xx =
    parsePrometheusValue(text, errCntName) ||
    parsePrometheusValue(text, 'flagguard_errors_5xx_total');

  return {
    timestamp,
    errorRatePct,
    p95LatencyMs,
    avgLatencyMs: Number((p95LatencyMs * 0.7).toFixed(1)),
    totalRequests,
    errors5xx,
    source: 'prometheus',
    cohorts: parsePrometheusCohorts(text),
  };
}
