'use client';

import React, { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

function CopyBlock({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="rounded-[20px] bg-white p-5">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold uppercase tracking-wide text-[#707070]">{title}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1.5 rounded-[980px] bg-[#f5f5f7] px-3 py-1 text-[12px] text-[#1d1d1f] transition hover:bg-[#e8e8ed]"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[#0071e3]" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto font-mono text-[12px] leading-[1.55] text-[#1d1d1f]">{code}</pre>
    </div>
  );
}

export function DocsTab({ flagsmithPublicUrl }: { flagsmithPublicUrl: string }) {
  const [origin, setOrigin] = useState('http://localhost:3000');

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      setOrigin(window.location.origin);
    }
  }, []);

  return (
    <div className="space-y-10">
      <div>
        <span className="text-[12px] font-medium text-[#0066cc]">Documentation</span>
        <h2 className="font-display mt-1 text-[32px] font-semibold leading-[1.15] tracking-[0.004em] text-[#1d1d1f]">
          How to use FlagGuard.
        </h2>
        <p className="mt-2 max-w-3xl text-[17px] leading-[1.47] text-[#707070]">
          FlagGuard sits alongside self-hosted Flagsmith to protect standard flags, progressive canaries, and multivariate flag rollouts with causal per-flag operational rollback attribution.
        </p>
      </div>

      {/* Step-by-Step Workflow */}
      <div className="grid gap-5 md:grid-cols-4">
        {[
          {
            step: '01',
            title: 'Connect Flagsmith',
            desc: 'Run the all-in-one Docker stack or attach to an existing Flagsmith server with docker-compose.flagguard.yml.',
          },
          {
            step: '02',
            title: 'Track Flag Cohorts',
            desc: 'Use @flagguard/sdk (3 lines) or expose /metrics so FlagGuard isolates errors per flag and multivariate variant.',
          },
          {
            step: '03',
            title: 'Roll Out Safely',
            desc: 'Step flags progressively (10% → 100%) via per-flag PERCENTAGE_SPLIT segments or CI/CD with flagguard rollout.',
          },
          {
            step: '04',
            title: 'Causal Auto-Rollback',
            desc: 'If a flag or variant breaches thresholds, FlagGuard disables only the culprit in Flagsmith and alerts Slack/Discord.',
          },
        ].map((item) => (
          <div key={item.step} className="rounded-[28px] bg-[#f5f5f7] p-6">
            <div className="numr text-[12px] font-semibold text-[#0066cc]">Step {item.step}</div>
            <h3 className="font-display mt-2 text-[19px] font-semibold text-[#1d1d1f]">{item.title}</h3>
            <p className="mt-2 text-[14px] leading-[1.47] text-[#707070]">{item.desc}</p>
          </div>
        ))}
      </div>

      {/* 3-Line @flagguard/sdk Integration */}
      <div className="rounded-[28px] bg-[#f5f5f7] p-7 space-y-4">
        <div>
          <span className="text-[12px] font-medium text-[#0066cc]">@flagguard/sdk · Zero Dependencies</span>
          <h3 className="font-display mt-1 text-[24px] font-semibold text-[#1d1d1f]">
            Drop-in Per-Flag &amp; Multivariate Telemetry
          </h3>
          <p className="mt-1.5 text-[15px] leading-[1.47] text-[#707070]">
            Install <code className="text-[#1d1d1f]">packages/sdk</code> (zero runtime dependencies) into any Node/Express service using <code className="text-[#1d1d1f]">@flagsmith/nodejs</code> to emit automatic per-flag cohort metrics.
          </p>
        </div>

        <CopyBlock
          title="1. Install @flagguard/sdk & @flagsmith/nodejs"
          code={`# Inside the FlagGuard repo or via local path:
npm install ./packages/sdk @flagsmith/nodejs

# Or copy into any standalone repository:
npx degit JojoAArtI/flagguard/packages/sdk ./vendor/flagguard-sdk
npm install ./vendor/flagguard-sdk @flagsmith/nodejs`}
        />

        <CopyBlock
          title="2. 3-Line Express / Node Middleware"
          code={`import { createFlagGuardTracker, extractFlagsmithSnapshot } from '@flagguard/sdk';

const tracker = createFlagGuardTracker({ serviceName: 'my-api' });
app.use(tracker.middleware((req) => req.flagsmithSnapshot));
app.get('/metrics', tracker.metricsHandler());

// Inside your route handler after evaluating Flagsmith:
req.flagsmithSnapshot = extractFlagsmithSnapshot(flags, ['new_checkout_v2', 'checkout_cta_experiment']);`}
        />
      </div>

      {/* AI Coding Agent Setup Prompt */}
      <div className="rounded-[28px] bg-[#f5f5f7] p-7 space-y-4">
        <div>
          <span className="text-[12px] font-medium text-[#0066cc]">Claude Code · Codex · Cursor · Antigravity</span>
          <h3 className="font-display mt-1 text-[24px] font-semibold text-[#1d1d1f]">
            Set It Up with One AI Agent Prompt
          </h3>
          <p className="mt-1.5 text-[15px] leading-[1.47] text-[#707070]">
            Paste this prompt into any coding agent inside your application repository to automatically wire Flagsmith flags, cohort metrics, and FlagGuard rollbacks.
          </p>
        </div>

        <CopyBlock
          title="Copy-Paste Coding Agent Prompt"
          code={`Connect this codebase to Flagsmith and FlagGuard (${origin}) step by step, verifying each step before proceeding:

1. Inspect the codebase to detect the language/framework and identify:
   - Where HTTP errors (5xx) and request latency (P95 ms) are tracked or where a /metrics endpoint should be exposed.
   - Which feature or multivariate experiment should be wrapped behind a Flagsmith feature flag.
   Ask me to confirm the flag name and max error-rate/latency thresholds first.

2. Ensure the Flagsmith SDK for this stack evaluates flags with user identity context (so PERCENTAGE_SPLIT canary rollouts and multivariate variants bucket users deterministically).

3. Expose a FlagGuard-compatible telemetry endpoint (JSON at /metrics?format=json with optional cohorts map per flag/variant, or Prometheus gauges).

4. Register the guardrail in FlagGuard via:
   POST ${origin}/api/rules
   Body: { "featureName": "<flag_name>", "maxErrorRatePct": 5, "maxP95LatencyMs": 450, "minSampleRequests": 5, "consecutiveBreachesRequired": 2, "enabled": true, "autoRollback": true }

5. Verify the integration by checking ${origin}/api/state and running a small test script or dry run.`}
        />
      </div>

      {/* Connecting Your Own App */}
      <div className="rounded-[28px] bg-[#f5f5f7] p-7 space-y-5">
        <div>
          <h3 className="font-display text-[24px] font-semibold text-[#1d1d1f]">
            1. Connect Your Service Telemetry
          </h3>
          <p className="mt-1.5 text-[15px] leading-[1.47] text-[#707070]">
            Go to <strong>Integrations → Telemetry Source</strong> and choose <strong>HTTP JSON</strong>, <strong>Prometheus</strong> (custom gauge names supported), or <strong>AWS CloudWatch</strong>.
          </p>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <CopyBlock
            title="HTTP JSON Contract (/metrics?format=json)"
            code={`{
  "errorRatePct": 1.25,
  "p95LatencyMs": 142.0,
  "avgLatencyMs": 68.4,
  "totalRequests": 420,
  "errors5xx": 5,
  "cohorts": {
    "checkout_cta_experiment:one_click_pay": {
      "flagName": "checkout_cta_experiment",
      "variant": "one_click_pay",
      "requests": 210,
      "errors5xx": 5,
      "errorRatePct": 2.38,
      "p95LatencyMs": 190.0
    }
  }
}`}
          />
          <CopyBlock
            title="Prometheus Exposition Contract (/metrics)"
            code={`flagguard_error_rate_pct 1.25
flagguard_latency_p95_ms 142.0
flagguard_requests_total 420
flagguard_errors_5xx_total 5
flagguard_flag_error_rate_pct{flag="checkout_cta_experiment",variant="one_click_pay"} 2.38`}
          />
        </div>
      </div>

      {/* Alertmanager / Grafana / CloudWatch Webhook Bridge */}
      <div className="rounded-[28px] bg-[#f5f5f7] p-7 space-y-5">
        <div>
          <h3 className="font-display text-[24px] font-semibold text-[#1d1d1f]">
            2. Push-Based Rollbacks (Alertmanager, Grafana, CloudWatch SNS)
          </h3>
          <p className="mt-1.5 text-[15px] leading-[1.47] text-[#707070]">
            Already alerting via Prometheus Alertmanager, Grafana, or AWS CloudWatch? Send alerts to{' '}
            <code className="text-[#1d1d1f]">{origin}/api/webhooks/alert</code> with a <code className="text-[#1d1d1f]">flag</code> label or <code className="text-[#1d1d1f]">?flag=your_flag</code> query parameter.
          </p>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <CopyBlock
            title="Prometheus alertmanager.yml"
            code={`receivers:
  - name: flagguard-rollback
    webhook_configs:
      - url: '${origin}/api/webhooks/alert'
        send_resolved: false`}
          />
          <CopyBlock
            title="Generic / Grafana / Curl Trigger"
            code={`curl -X POST "${origin}/api/webhooks/alert?flag=new_checkout_v2" \\
  -H "Content-Type: application/json" \\
  -d '{"status":"firing","reason":"5xx error rate exceeded 5% in production"}'`}
          />
        </div>
      </div>

      {/* Flagsmith Environment Webhook + CLI */}
      <div className="rounded-[28px] bg-[#f5f5f7] p-7 space-y-5">
        <div>
          <h3 className="font-display text-[24px] font-semibold text-[#1d1d1f]">
            3. Flagsmith Webhooks, Attach Mode &amp; CI/CD CLI
          </h3>
          <p className="mt-1.5 text-[15px] leading-[1.47] text-[#707070]">
            Register FlagGuard as an Environment Webhook inside{' '}
            <a href={flagsmithPublicUrl} target="_blank" rel="noreferrer" className="text-[#0066cc] hover:underline">
              Flagsmith ({flagsmithPublicUrl}) ›
            </a>{' '}
            or gate CI/CD deployments using <code className="text-[#1d1d1f]">node cli/flagguard.mjs rollout</code>.
          </p>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <CopyBlock
            title="Attach to Existing Self-Hosted Flagsmith (Required Auth)"
            code={`EXTERNAL_FLAGSMITH_URL=https://flagsmith.example.com \\
FLAGSMITH_API_TOKEN=fs_master_key \\
FLAGSMITH_ENVIRONMENT_KEY=ser_or_env_key \\
FLAGGUARD_ADMIN_PASSWORD=$(openssl rand -base64 18) \\
FLAGGUARD_API_KEY=$(openssl rand -hex 24) \\
FLAGGUARD_ALERT_SECRET=$(openssl rand -hex 24) \\
METRICS_ENDPOINT_URL=http://host.docker.internal:4000/metrics?format=json \\
docker compose -f docker-compose.flagguard.yml up -d --build`}
          />
          <CopyBlock
            title="FlagGuard CLI & CI/CD Gate"
            code={`node cli/flagguard.mjs init
node cli/flagguard.mjs status
node cli/flagguard.mjs guard --flag checkout_cta_experiment --variant one_click_pay --max-error 5
node cli/flagguard.mjs rollout --flag express_shipping_banner --steps 10,25,50,100 --interval 8
node cli/flagguard.mjs watch`}
          />
        </div>
      </div>
    </div>
  );
}
