/**
 * @flagguard/sdk
 * Zero-dependency telemetry & per-flag cohort tracker for self-hosted Flagsmith + FlagGuard.
 */

function summarizeRows(rows) {
  const total = rows.length;
  if (total === 0) {
    return {
      requests: 0,
      errors5xx: 0,
      errorRatePct: 0,
      avgLatencyMs: 0,
      p95LatencyMs: 0,
    };
  }
  const errors5xx = rows.filter((r) => r.status >= 500).length;
  const latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const sum = latencies.reduce((acc, v) => acc + v, 0);
  const p95Idx = Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95));
  return {
    requests: total,
    errors5xx,
    errorRatePct: Number(((errors5xx / total) * 100).toFixed(2)),
    avgLatencyMs: Number((sum / total).toFixed(1)),
    p95LatencyMs: Number(latencies[p95Idx].toFixed(1)),
  };
}

/**
 * Extracts a normalized flag/variant snapshot from a @flagsmith/nodejs Flags instance.
 */
export function extractFlagsmithSnapshot(flagsObj, flagNames = []) {
  const snapshot = {};
  if (!flagsObj || typeof flagsObj.isFeatureEnabled !== 'function') {
    return snapshot;
  }
  const names = flagNames.length > 0 ? flagNames : Object.keys(flagsObj.flags || {});
  for (const name of names) {
    const enabled = Boolean(flagsObj.isFeatureEnabled(name));
    const val = typeof flagsObj.getFeatureValue === 'function' ? flagsObj.getFeatureValue(name) : null;
    if (!enabled) {
      snapshot[name] = false;
    } else if (val !== null && val !== undefined && String(val) !== '') {
      snapshot[name] = String(val);
    } else {
      snapshot[name] = true;
    }
  }
  return snapshot;
}

/**
 * Creates a sliding-window FlagGuard telemetry tracker with automatic per-flag & per-variant cohort slicing.
 */
export function createFlagGuardTracker(options = {}) {
  const windowMs = Math.max(5_000, Number(options.windowMs || 30_000));
  const serviceName = String(options.serviceName || 'app');
  const rows = [];

  function prune(now = Date.now()) {
    const cutoff = now - windowMs;
    while (rows.length > 0 && rows[0].ts < cutoff) {
      rows.shift();
    }
  }

  function record({ status = 200, latencyMs = 0, flags = {} }) {
    const now = Date.now();
    rows.push({
      ts: now,
      status: Number(status),
      latencyMs: Math.max(0, Number(latencyMs)),
      flags: flags && typeof flags === 'object' ? flags : {},
    });
    prune(now);
  }

  function getMetricsSnapshot() {
    prune();
    const overall = summarizeRows(rows);
    const buckets = new Map();

    for (const row of rows) {
      for (const [flagName, rawVal] of Object.entries(row.flags || {})) {
        const variant =
          typeof rawVal === 'boolean' ? (rawVal ? 'true' : 'false') : String(rawVal ?? 'false');
        const key = `${flagName}:${variant}`;
        if (!buckets.has(key)) buckets.set(key, { flagName, variant, rows: [] });
        buckets.get(key).rows.push(row);
      }
    }

    const cohorts = {};
    for (const [key, b] of buckets.entries()) {
      cohorts[key] = {
        key,
        flagName: b.flagName,
        variant: b.variant,
        ...summarizeRows(b.rows),
      };
    }

    return {
      service: serviceName,
      timestamp: new Date().toISOString(),
      windowSeconds: windowMs / 1000,
      totalRequests: overall.requests,
      errors5xx: overall.errors5xx,
      errorRatePct: overall.errorRatePct,
      avgLatencyMs: overall.avgLatencyMs,
      p95LatencyMs: overall.p95LatencyMs,
      rps: Number((overall.requests / (windowMs / 1000)).toFixed(2)),
      cohorts,
    };
  }

  function toPrometheusText() {
    const s = getMetricsSnapshot();
    const lines = [
      '# HELP flagguard_requests_total Total requests in sliding window',
      '# TYPE flagguard_requests_total gauge',
      `flagguard_requests_total ${s.totalRequests}`,
      '# HELP flagguard_errors_5xx_total Total 5xx errors in sliding window',
      '# TYPE flagguard_errors_5xx_total gauge',
      `flagguard_errors_5xx_total ${s.errors5xx}`,
      '# HELP flagguard_error_rate_pct Error rate percentage in sliding window',
      '# TYPE flagguard_error_rate_pct gauge',
      `flagguard_error_rate_pct ${s.errorRatePct}`,
      '# HELP flagguard_latency_p95_ms P95 latency in milliseconds',
      '# TYPE flagguard_latency_p95_ms gauge',
      `flagguard_latency_p95_ms ${s.p95LatencyMs}`,
      '# HELP flagguard_flag_error_rate_pct Per-flag cohort 5xx error rate',
      '# TYPE flagguard_flag_error_rate_pct gauge',
    ];
    for (const c of Object.values(s.cohorts)) {
      lines.push(`flagguard_flag_error_rate_pct{flag="${c.flagName}",variant="${c.variant}"} ${c.errorRatePct}`);
    }
    lines.push('# HELP flagguard_flag_latency_p95_ms Per-flag cohort P95 latency');
    lines.push('# TYPE flagguard_flag_latency_p95_ms gauge');
    for (const c of Object.values(s.cohorts)) {
      lines.push(`flagguard_flag_latency_p95_ms{flag="${c.flagName}",variant="${c.variant}"} ${c.p95LatencyMs}`);
    }
    lines.push('# HELP flagguard_flag_requests_total Per-flag cohort requests');
    lines.push('# TYPE flagguard_flag_requests_total gauge');
    for (const c of Object.values(s.cohorts)) {
      lines.push(`flagguard_flag_requests_total{flag="${c.flagName}",variant="${c.variant}"} ${c.requests}`);
    }
    return lines.join('\n') + '\n';
  }

  /**
   * Express / Connect middleware that tracks latency, HTTP status, and Flagsmith flags per request.
   */
  function middleware(getRequestFlags) {
    return (req, res, next) => {
      const start = Date.now();
      res.on('finish', () => {
        const latencyMs = Date.now() - start;
        const resolvedFlags =
          (typeof getRequestFlags === 'function' ? getRequestFlags(req, res) : req.flagsmithSnapshot) || {};
        record({
          status: res.statusCode,
          latencyMs,
          flags: resolvedFlags,
        });
      });
      next();
    };
  }

  /**
   * Ready-to-mount Node/Express HTTP handler for `/metrics` (JSON or Prometheus).
   */
  function metricsHandler() {
    return (req, res) => {
      const url = new URL(req.url || '/metrics', 'http://localhost');
      const accept = req.headers?.accept || '';
      if (url.searchParams.get('format') === 'json' || accept.includes('application/json')) {
        const body = JSON.stringify(getMetricsSnapshot());
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(body);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
      res.end(toPrometheusText());
    };
  }

  return {
    record,
    getMetricsSnapshot,
    toPrometheusText,
    middleware,
    metricsHandler,
  };
}
