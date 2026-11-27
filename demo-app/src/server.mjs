import http from 'node:http';
import fs from 'node:fs';
import { Flagsmith } from '@flagsmith/nodejs';

const PORT = Number(process.env.PORT || 4000);
const BOOTSTRAP_FILE = process.env.BOOTSTRAP_FILE || '/bootstrap/config.json';
const FLAGSMITH_API_URL = (process.env.FLAGSMITH_API_URL || 'http://flagsmith:8000/api/v1/').replace(/\/?$/, '/');

function loadBootstrap() {
  if (process.env.FLAGSMITH_ENVIRONMENT_KEY) {
    return {
      environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY,
      serverApiKey: process.env.FLAGSMITH_ENVIRONMENT_KEY,
    };
  }
  if (fs.existsSync(BOOTSTRAP_FILE)) {
    return JSON.parse(fs.readFileSync(BOOTSTRAP_FILE, 'utf8'));
  }
  return null;
}

let flagsmithClient = null;
let currentEnvKey = null;

function getFlagsmith() {
  const cfg = loadBootstrap();
  const key = cfg?.serverApiKey || cfg?.environmentApiKey || process.env.FLAGSMITH_ENVIRONMENT_KEY;
  if (!key) return null;
  if (!flagsmithClient || currentEnvKey !== key) {
    currentEnvKey = key;
    flagsmithClient = new Flagsmith({
      environmentKey: key,
      apiUrl: FLAGSMITH_API_URL,
      enableLocalEvaluation: key.startsWith('ser.'),
      environmentRefreshIntervalSeconds: 2,
      enableAnalytics: true,
    });
  }
  return flagsmithClient;
}

// Sliding window telemetry (last 30 seconds of requests)
const requestLog = [];
const WINDOW_MS = 30_000;

function recordMetric(status, latencyMs, flagsSnapshot) {
  const now = Date.now();
  requestLog.push({ ts: now, status, latencyMs, flags: flagsSnapshot });
  const cutoff = now - WINDOW_MS;
  while (requestLog.length > 0 && requestLog[0].ts < cutoff) {
    requestLog.shift();
  }
}

function summarizeSlice(rows) {
  const total = rows.length;
  if (total === 0) {
    return { requests: 0, errors5xx: 0, errorRatePct: 0, avgLatencyMs: 0, p95LatencyMs: 0 };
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

function computeStats() {
  const now = Date.now();
  const cutoff = now - WINDOW_MS;
  while (requestLog.length > 0 && requestLog[0].ts < cutoff) {
    requestLog.shift();
  }

  const overall = summarizeSlice(requestLog);

  // Compute per-flag and per-variant cohort breakdowns from Flagsmith evaluation snapshots
  const buckets = new Map();
  for (const row of requestLog) {
    const f = row.flags || {};
    const entries = [
      { flagName: 'new_checkout_v2', variant: f.new_checkout_v2 ? 'true' : 'false' },
      { flagName: 'ai_fraud_scorer', variant: f.ai_fraud_scorer ? 'true' : 'false' },
      { flagName: 'express_shipping_banner', variant: f.express_shipping_banner ? 'true' : 'false' },
      { flagName: 'checkout_cta_experiment', variant: String(f.checkout_cta_experiment || 'control') },
    ];
    for (const e of entries) {
      const key = `${e.flagName}:${e.variant}`;
      if (!buckets.has(key)) buckets.set(key, { flagName: e.flagName, variant: e.variant, rows: [] });
      buckets.get(key).rows.push(row);
    }
  }

  const cohorts = {};
  for (const [key, b] of buckets.entries()) {
    cohorts[key] = {
      key,
      flagName: b.flagName,
      variant: b.variant,
      ...summarizeSlice(b.rows),
    };
  }

  return {
    windowSeconds: WINDOW_MS / 1000,
    totalRequests: overall.requests,
    errors5xx: overall.errors5xx,
    errorRatePct: overall.errorRatePct,
    avgLatencyMs: overall.avgLatencyMs,
    p95LatencyMs: overall.p95LatencyMs,
    rps: Number((overall.requests / (WINDOW_MS / 1000)).toFixed(2)),
    cohorts,
  };
}

let lastFlags = {
  new_checkout_v2: false,
  ai_fraud_scorer: false,
  express_shipping_banner: true,
  bannerText: 'Free Express Shipping Today!',
  checkout_cta_experiment: 'control',
};

async function evaluateFlags(userId) {
  const client = getFlagsmith();
  if (!client) return lastFlags;
  try {
    const flags = userId
      ? await client.getIdentityFlags(String(userId), { plan: 'pro' })
      : await client.getEnvironmentFlags();
    const expEnabled = flags.isFeatureEnabled('checkout_cta_experiment');
    const expVariant = expEnabled
      ? String(flags.getFeatureValue('checkout_cta_experiment') || 'control')
      : 'control';
    lastFlags = {
      new_checkout_v2: flags.isFeatureEnabled('new_checkout_v2'),
      ai_fraud_scorer: flags.isFeatureEnabled('ai_fraud_scorer'),
      express_shipping_banner: flags.isFeatureEnabled('express_shipping_banner'),
      bannerText: flags.getFeatureValue('express_shipping_banner') || 'Free Express Shipping Today!',
      checkout_cta_experiment: expVariant,
    };
  } catch (err) {
    console.error('[demo-app] Flagsmith evaluation error:', err.message);
  }
  return lastFlags;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    const stats = computeStats();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'flagshop-checkout', stats, flags: lastFlags }));
    return;
  }

  if (url.pathname === '/metrics') {
    const stats = computeStats();
    const accept = req.headers.accept || '';
    if (url.searchParams.get('format') === 'json' || accept.includes('application/json')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ service: 'flagshop-checkout', timestamp: new Date().toISOString(), ...stats, flags: lastFlags }));
      return;
    }

    const lines = [
      '# HELP flagshop_requests_total Total requests in sliding window',
      '# TYPE flagshop_requests_total gauge',
      `flagshop_requests_total ${stats.totalRequests}`,
      '# HELP flagshop_errors_5xx_total Total 5xx errors in sliding window',
      '# TYPE flagshop_errors_5xx_total gauge',
      `flagshop_errors_5xx_total ${stats.errors5xx}`,
      '# HELP flagshop_error_rate_pct Error rate percentage in sliding window',
      '# TYPE flagshop_error_rate_pct gauge',
      `flagshop_error_rate_pct ${stats.errorRatePct}`,
      '# HELP flagshop_latency_p95_ms P95 latency in milliseconds',
      '# TYPE flagshop_latency_p95_ms gauge',
      `flagshop_latency_p95_ms ${stats.p95LatencyMs}`,
      '# HELP flagguard_flag_error_rate_pct Per-flag cohort 5xx error rate',
      '# TYPE flagguard_flag_error_rate_pct gauge',
    ];
    for (const c of Object.values(stats.cohorts)) {
      lines.push(`flagguard_flag_error_rate_pct{flag="${c.flagName}",variant="${c.variant}"} ${c.errorRatePct}`);
    }
    lines.push('# HELP flagguard_flag_latency_p95_ms Per-flag cohort P95 latency');
    lines.push('# TYPE flagguard_flag_latency_p95_ms gauge');
    for (const c of Object.values(stats.cohorts)) {
      lines.push(`flagguard_flag_latency_p95_ms{flag="${c.flagName}",variant="${c.variant}"} ${c.p95LatencyMs}`);
    }
    lines.push('# HELP flagguard_flag_requests_total Per-flag cohort requests');
    lines.push('# TYPE flagguard_flag_requests_total gauge');
    for (const c of Object.values(stats.cohorts)) {
      lines.push(`flagguard_flag_requests_total{flag="${c.flagName}",variant="${c.variant}"} ${c.requests}`);
    }

    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
    res.end(lines.join('\n') + '\n');
    return;
  }

  if (url.pathname === '/checkout') {
    const userId = url.searchParams.get('userId') || `user_${Math.floor(Math.random() * 10000)}`;
    const flags = await evaluateFlags(userId);

    // Base healthy latency 35-85ms
    let simulatedLatency = 35 + Math.random() * 50;
    let status = 200;
    let errorReason = null;

    // Flag 1: new_checkout_v2 introduces a 32% payment gateway 502 error rate + latency bump
    if (flags.new_checkout_v2) {
      simulatedLatency += 140 + Math.random() * 120;
      if (Math.random() < 0.32) {
        status = 502;
        errorReason = 'PaymentGatewayTimeoutException in checkout_v2 pipeline';
      }
    }

    // Flag 2: ai_fraud_scorer adds heavy inference latency (520-850ms) and occasional 504
    if (flags.ai_fraud_scorer) {
      simulatedLatency += 500 + Math.random() * 350;
      if (Math.random() < 0.12) {
        status = 504;
        errorReason = 'FraudScorerInferenceTimeout';
      }
    }

    // Flag 4 (Multivariate): checkout_cta_experiment === "one_click_pay" introduces 42% 502 errors ONLY for that cohort
    if (flags.checkout_cta_experiment === 'one_click_pay') {
      simulatedLatency += 180 + Math.random() * 160;
      if (Math.random() < 0.42) {
        status = 502;
        errorReason = 'OneClickPayTokenizationError in variant one_click_pay';
      }
    }

    await new Promise((r) => setTimeout(r, Math.min(simulatedLatency, 1200)));
    recordMetric(status, simulatedLatency, flags);

    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: status === 200,
        status,
        userId,
        orderId: status === 200 ? `ord_${Date.now().toString(36)}` : null,
        latencyMs: Number(simulatedLatency.toFixed(1)),
        error: errorReason,
        flags,
      })
    );
    return;
  }

  // Root: Simple status & interactive storefront summary
  const stats = computeStats();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html>
<html>
<head><title>FlagShop Checkout Service</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;background:#ffffff;color:#1d1d1f;margin:0;letter-spacing:-0.022em}
  .wrap{max-width:780px;margin:0 auto;padding:64px 24px}
  h1{font-size:44px;font-weight:700;letter-spacing:-0.028em;margin:0 0 8px}
  p{color:#707070;font-size:17px;line-height:1.47;margin:0 0 28px}
  .card{background:#f5f5f7;border-radius:28px;padding:28px;margin-top:16px}
  h3{font-size:21px;font-weight:600;margin:0 0 12px}
  pre{background:#ffffff;border-radius:18px;padding:16px;font-size:13px;color:#1d1d1f;overflow-x:auto;margin:0 0 20px}
  code{background:#e8e8ed;padding:3px 8px;border-radius:999px;font-size:13px;color:#1d1d1f}
  a{color:#0066cc;text-decoration:none} a:hover{text-decoration:underline}
</style>
</head>
<body>
  <div class="wrap">
    <h1>FlagShop Checkout</h1>
    <p>Sample microservice powered by live <strong>Self-Hosted Flagsmith</strong> SDK evaluation &amp; per-variant telemetry.</p>
    <div class="card">
      <h3>Active Flags</h3>
      <pre>${JSON.stringify(lastFlags, null, 2)}</pre>
      <h3>Sliding Window Telemetry &amp; Cohorts (30s)</h3>
      <pre style="margin-bottom:0">${JSON.stringify(stats, null, 2)}</pre>
    </div>
    <p style="margin-top:24px;font-size:14px">Endpoints: <code>GET /checkout?userId=u1</code> · <code>GET /metrics</code> · <code>GET /metrics?format=json</code> · <code>GET /health</code></p>
  </div>
</body>
</html>`);
});

server.listen(PORT, () => {
  console.log(`[demo-app] FlagShop Checkout listening on :${PORT}`);
});
