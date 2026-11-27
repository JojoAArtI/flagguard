#!/usr/bin/env node

const BASE_URL = (process.env.FLAGGUARD_URL || 'http://localhost:3000').replace(/\/$/, '');
const API_KEY = process.env.FLAGGUARD_API_KEY || '';
const [, , command, ...args] = process.argv;

export function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    if (list[i].startsWith('--')) {
      const key = list[i].slice(2);
      const val = list[i + 1] && !list[i + 1].startsWith('--') ? list[++i] : 'true';
      out[key] = val;
    }
  }
  return out;
}

async function fetchJson(path, init) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers || {}) };
  if (API_KEY) headers['Authorization'] = `Bearer ${API_KEY}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function cmdInit(opts) {
  console.log(`\nChecking FlagGuard Control Plane @ ${BASE_URL}...`);

  if (opts['flagsmith-url'] || opts['env-key'] || opts['api-token'] || opts['metrics-url']) {
    const payload = {
      ...(opts['flagsmith-url'] ? { flagsmithUrl: opts['flagsmith-url'], flagsmithPublicUrl: opts['flagsmith-url'] } : {}),
      ...(opts['env-key'] ? { environmentApiKey: opts['env-key'] } : {}),
      ...(opts['api-token'] ? { adminToken: opts['api-token'] } : {}),
      ...(opts['metrics-url'] ? { metricSourceType: 'http_json', endpointUrl: opts['metrics-url'] } : {}),
    };
    const res = await fetchJson('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
    console.log(`Flagsmith connection test: ${res.ok ? 'OK' : 'FAILED'} (${res.testResult?.flagCount ?? 0} flags)`);
  }

  const s = await fetchJson('/api/state');
  console.log(`Flagsmith API:  ${s.connection.flagsmithUrl}`);
  console.log(`Project / Env:  ${s.connection.projectName} / ${s.connection.environmentName}`);
  console.log(`Metrics Source: ${s.metricSource.type} -> ${s.metricSource.endpointUrl}`);
  console.log(`Flags Synced:   ${(s.flags || []).length}`);
  console.log(`Armed Rules:    ${(s.guardRules || []).filter((r) => r.enabled).length}`);
  console.log(`\nRegister Flagsmith Environment Webhook -> ${BASE_URL}/api/webhooks/flagsmith`);
  console.log(`Alertmanager / SNS Webhook Endpoint   -> ${BASE_URL}/api/webhooks/alert\n`);
}

async function cmdStatus() {
  const s = await fetchJson('/api/state');
  const latest = s.telemetryHistory?.[s.telemetryHistory.length - 1];
  console.log(`\nFlagGuard @ ${BASE_URL}`);
  console.log(`Flagsmith: ${s.connection.flagsmithPublicUrl} (${s.connection.projectName} / ${s.connection.environmentName})`);
  if (latest) {
    console.log(`Telemetry: 5xx=${latest.errorRatePct}% | p95=${latest.p95LatencyMs}ms | reqs=${latest.totalRequests}`);
  }
  console.log('\nFlags:');
  for (const f of s.flags || []) {
    const mv = f.type === 'MULTIVARIATE' ? ` [MV: ${(f.variants || []).map((v) => `${v.value}=${v.percentageAllocation}%`).join(', ')}]` : '';
    console.log(`  - ${f.name.padEnd(28)} ${f.enabled ? 'ON ' : 'OFF'}${mv}`);
  }
  console.log(`\nIncidents: ${(s.incidents || []).length}\n`);
}

async function cmdGuard(opts) {
  if (!opts.flag) {
    throw new Error('Usage: flagguard guard --flag <name> [--variant <name>] [--max-error 5] [--max-latency 450]');
  }
  const res = await fetchJson('/api/rules', {
    method: 'POST',
    body: JSON.stringify({
      featureName: opts.flag,
      ...(opts.variant ? { targetVariant: opts.variant } : {}),
      maxErrorRatePct: Number(opts['max-error'] ?? 5),
      maxP95LatencyMs: Number(opts['max-latency'] ?? 450),
      enabled: true,
      autoRollback: true,
    }),
  });
  console.log('Saved guardrail:', JSON.stringify(res.rule, null, 2));
}

async function cmdSimulate(opts) {
  const flag = opts.flag || 'new_checkout_v2';
  const enabled = opts.off ? false : true;
  await fetchJson('/api/flags/toggle', {
    method: 'POST',
    body: JSON.stringify({ featureName: flag, enabled }),
  });
  console.log(`Toggled ${flag} -> ${enabled ? 'ON' : 'OFF'}. Run "flagguard watch" to observe auto-rollback.`);
}

async function cmdRollout(opts) {
  if (!opts.flag) {
    throw new Error('Usage: flagguard rollout --flag <name> [--steps 10,25,50,100] [--interval 8] [--no-wait]');
  }
  const steps = String(opts.steps || '10,25,50,100')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 100);
  const stepIntervalSeconds = Number(opts.interval ?? 8);
  const wait = opts['no-wait'] !== 'true';

  const started = await fetchJson('/api/canary', {
    method: 'POST',
    body: JSON.stringify({
      action: 'start',
      featureName: opts.flag,
      steps,
      stepIntervalSeconds,
    }),
  });

  console.log(
    `Started canary rollout for "${opts.flag}" (${steps.join('% -> ')}%, interval=${stepIntervalSeconds}s)`
  );

  if (!wait) return;

  let lastPct = started.canary?.currentPercentage ?? steps[0];
  console.log(`  [${new Date().toLocaleTimeString()}] Canary at ${lastPct}%`);

  const maxWaitMs = (steps.length * stepIntervalSeconds + 60) * 1000;
  const startMs = Date.now();

  while (Date.now() - startMs < maxWaitMs) {
    await sleep(2000);
    const s = await fetchJson('/api/state');
    const canary = (s.canaryRollouts || []).find((c) => c.featureName === opts.flag);
    const latest = s.telemetryHistory?.[s.telemetryHistory.length - 1];

    if (!canary) {
      throw new Error(`Canary rollout for "${opts.flag}" was removed.`);
    }

    if (canary.currentPercentage !== lastPct) {
      lastPct = canary.currentPercentage;
      console.log(
        `  [${new Date().toLocaleTimeString()}] Canary stepped -> ${lastPct}% | 5xx=${latest?.errorRatePct ?? 0}% p95=${latest?.p95LatencyMs ?? 0}ms`
      );
    }

    if (canary.status === 'completed') {
      console.log(`\nPASS: Rollout for "${opts.flag}" completed safely at 100%.`);
      return;
    }

    if (canary.status === 'rolled_back') {
      const latestInc = (s.incidents || []).find((i) => i.featureName === opts.flag);
      console.error(
        `\nFAIL: Auto-rollback triggered for "${opts.flag}"! ${latestInc ? latestInc.reason : 'Threshold breached.'}`
      );
      process.exit(1);
    }
  }

  throw new Error(`Timed out waiting for "${opts.flag}" canary rollout to finish.`);
}

async function cmdWatch() {
  console.log(`Watching FlagGuard telemetry at ${BASE_URL} (Ctrl+C to exit)...\n`);
  setInterval(async () => {
    try {
      const s = await fetchJson('/api/state');
      const latest = s.telemetryHistory?.[s.telemetryHistory.length - 1];
      const activeFlags = (s.flags || []).filter((f) => f.enabled).map((f) => f.name).join(', ') || 'none';
      console.log(
        `[${new Date().toLocaleTimeString()}] err=${latest?.errorRatePct ?? 0}% p95=${latest?.p95LatencyMs ?? 0}ms | ON=[${activeFlags}] | rollbacks=${(s.incidents || []).length}`
      );
    } catch (err) {
      console.error('Poll error:', err.message);
    }
  }, 2000);
}

async function main() {
  const opts = parseArgs(args);
  switch (command) {
    case 'init':
      await cmdInit(opts);
      break;
    case 'status':
      await cmdStatus();
      break;
    case 'guard':
      await cmdGuard(opts);
      break;
    case 'toggle':
      await cmdSimulate(opts);
      break;
    case 'rollout':
      await cmdRollout(opts);
      break;
    case 'watch':
      await cmdWatch();
      break;
    default:
      console.log(`FlagGuard CLI
Usage:
  node cli/flagguard.mjs init [--flagsmith-url URL] [--env-key KEY] [--api-token TOKEN] [--metrics-url URL]
  node cli/flagguard.mjs status
  node cli/flagguard.mjs guard --flag new_checkout_v2 [--variant one_click_pay] --max-error 5 --max-latency 450
  node cli/flagguard.mjs toggle --flag new_checkout_v2 [--off]
  node cli/flagguard.mjs rollout --flag express_shipping_banner --steps 10,25,50,100 --interval 8
  node cli/flagguard.mjs watch`);
  }
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() || '');
if (isDirectRun) {
  main().catch((err) => {
    console.error('Error:', err.message);
    process.exit(1);
  });
}
