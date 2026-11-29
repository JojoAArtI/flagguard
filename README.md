# FlagGuard — Guarded Rollouts, Multivariate Safety & Auto-Rollback Engine for Self-Hosted Flagsmith

**FlagGuard** is an open-source progressive delivery, per-flag telemetry-correlation, and automatic rollback companion built for **self-hosted Flagsmith**.

> For the full technical reference (complete API docs, security architecture, AWS resource inventory, and file-by-file breakdown), see **[DOCUMENTATION.md](./DOCUMENTATION.md)**. Licensed under **[MIT](./LICENSE)**.

Whenever a feature flag, progressive canary, or multivariate flag rollout is active in Flagsmith, FlagGuard continuously evaluates service & per-flag operational health (5xx error rate & P95 latency) — or listens for external monitoring alerts — and **automatically disables broken flags or zeroes out failing multivariate variants in Flagsmith** before an outage spreads.

> **Scope note on Flagsmith Experimentation:** FlagGuard's multivariate demo (`checkout_cta_experiment`) is a **multivariate flag rollout safety demo** that tracks per-variant operational health (5xx error rate and P95 latency) rather than Flagsmith Experimentation conversion metrics, exposure events, or Bayesian win probabilities. It complements Flagsmith Experimentation by acting as an automated safety net for variant rollouts.

---

## Why FlagGuard?

Self-hosted Flagsmith gives teams complete control over feature flags, segments, and webhooks — **but does not include built-in metric-triggered kill switches, per-variant failure isolation, or automated progressive canary stepping out of the box**.

FlagGuard packages that entire safety layer into one drop-in open-source toolkit:

- **Per-Flag & Multivariate Cohort Attribution:** Isolates regressions to the exact offending flag or multivariate variant (`checkout_cta_experiment:one_click_pay` vs `control`) and zeroes out only the failing variant while keeping healthy flags and `control` traffic untouched.
- **Pre/Post-Toggle Change Correlation:** Tracks Flagsmith `FLAG_UPDATED` webhooks to compute before-and-after metric deltas (`Δ 5xx` & `Δ P95`) and spares unrelated longstanding flags during a spike.
- **Dedicated Per-Flag Progressive Canaries:** Auto-discovers `projectId` and `environmentId` on attach and steps per-flag `PERCENTAGE_SPLIT` segments (`canary_<flag_name>`, e.g. `10% → 25% → 50% → 100%`) using each flag's own `GuardRule` thresholds, dropping back to `0%` on breach.
- **Zero-Dependency `@flagguard/sdk` Middleware ([packages/sdk](./packages/sdk)):** 3-line Express/Node wrapper around `@flagsmith/nodejs` that automatically emits per-flag & per-variant cohort telemetry at `/metrics`.
- **Two Deployment Modes:**
  1. **Isolated Local Demo Stack (`docker-compose.yml`):** Boots self-hosted Flagsmith, Postgres, Flagsmith task processor, `flagshop` sample microservice, `flagguard`, and auto-seeds flags, a multivariate flag (`checkout_cta_experiment`), `PERCENTAGE_SPLIT` segments, and webhooks.
  2. **Attach to Your Existing Flagsmith (`docker-compose.flagguard.yml`):** Authenticated standalone sidecar pointing at your existing self-hosted Flagsmith (`EXTERNAL_FLAGSMITH_URL` + `FLAGSMITH_API_TOKEN` + `FLAGSMITH_ENVIRONMENT_KEY`, with automatic `projectId` & `environmentId` discovery).
- **CI/CD Canary Gate & GitHub Action:** `node cli/flagguard.mjs rollout --wait` exits `0` when a rollout reaches `100%` cleanly and exits `1` on auto-rollback (see [`.github/workflows/flagguard-canary.yml`](./.github/workflows/flagguard-canary.yml)).
- **Pluggable Telemetry & Universal Alert Bridge:** Supports **HTTP JSON**, **Prometheus** (with configurable gauge names & labeled cohorts), **AWS CloudWatch** (`FlagGuard/Workloads` or native `AWS/Lambda` `Errors`), plus `POST /api/webhooks/alert` for **Alertmanager**, **Grafana**, and **AWS CloudWatch SNS**.
- **AWS-Native Edge Sync (Optional):** Syncs flag states to **AWS DynamoDB** (`QueryCommand` edge cache), discovers **Lambda & ECS** workloads, auto-provisions **CloudWatch Alarm → SNS** rollback triggers, and emits **EventBridge** audit events.

---

## Architecture

```text
  ┌───────────────────────┐        SDK Evaluation         ┌───────────────────────────┐
  │  FlagShop / Your App  │ ────────────────────────────▶ │   Self-Hosted Flagsmith   │
  │  (@flagguard/sdk)     │ ◀──────────────────────────── │  (:8000 API + UI + Worker)│
  └──────────┬────────────┘                               └──────────┬───────────▲────┘
             │                                                       │           │
             │ Telemetry + Per-Flag Cohorts (2.5s)   FLAG_UPDATED    │           │ Admin API
             │ HTTP JSON / Prometheus / CloudWatch   Webhook (HMAC)  │           │ Auto-Rollback,
             ▼                                                       ▼           │ Variant Zero & % Canary
  ┌──────────────────────────────────────────────────────────────────────────────┴────┐
  │                        FlagGuard Control Plane & Engine (:3000)                   │
  │  Overview · AWS Control Plane · Flags & Guardrails · Canaries · Incidents · Docs  │
  └──────────▲───────────────────────────────────────────────────────────┬────────────┘
             │ Inbound Alert Webhook                                     │ Outbound Alerts
             │ (Prometheus Alertmanager / Grafana / CloudWatch SNS)      ▼
     External Monitoring                                           Slack / Discord / Webhook
```

---

## Quick Start

### Option 1: Isolated Local Demo Stack (Published Demo Defaults — Local Dev Only)

```bash
git clone https://github.com/JojoAArtI/flagguard.git
cd flagguard
docker compose up --build
```

Once healthy:
- **FlagGuard Control Plane:** [http://localhost:3000](http://localhost:3000) *(Demo mode leaves `FLAGGUARD_ADMIN_PASSWORD` unset locally for 1-click exploration; never expose Option 1 publicly without setting `FLAGGUARD_ADMIN_PASSWORD`, `FLAGGUARD_API_KEY`, `FLAGGUARD_ALERT_SECRET`, and `PREVENT_SIGNUP=true`.)*
- **Self-Hosted Flagsmith UI (Demo Defaults):** [http://localhost:8000](http://localhost:8000) (`demo@flagguard.dev` / `ToggleWars!2026#Safe`)
- **FlagShop Sample Service:** [http://localhost:4000](http://localhost:4000)

### Option 2: Attach FlagGuard to Your Existing Self-Hosted Flagsmith (Auth Required)

`docker-compose.flagguard.yml` enforces admin, CLI, and alert webhook credentials and auto-discovers your `projectId` and `environmentId` from `FLAGSMITH_ENVIRONMENT_KEY`:

```bash
EXTERNAL_FLAGSMITH_URL=https://flagsmith.yourcompany.com \
FLAGSMITH_API_TOKEN=<master-api-key> \
FLAGSMITH_ENVIRONMENT_KEY=<environment-api-key> \
FLAGGUARD_ADMIN_PASSWORD=$(openssl rand -base64 18) \
FLAGGUARD_API_KEY=$(openssl rand -hex 24) \
FLAGGUARD_ALERT_SECRET=$(openssl rand -hex 24) \
METRICS_ENDPOINT_URL=http://host.docker.internal:4000/metrics?format=json \
docker compose -f docker-compose.flagguard.yml up -d --build
```

*(Set `COOKIE_SECURE=true` when serving FlagGuard behind HTTPS.)*

---

## Guided Demo Scenarios (30 Seconds)

Open **FlagGuard** at [http://localhost:3000](http://localhost:3000) and click **Demo Sandbox**:

1. **Scenario 1 — Broken Checkout Rollout:** Turns `new_checkout_v2` ON in Flagsmith (`~32%` HTTP 502 rate). FlagGuard detects consecutive breaches, spares healthy flags via causal correlation, **auto-disables `new_checkout_v2` in Flagsmith**, and logs the before/after delta.
2. **Scenario 2 — Slow ML Fraud Scorer:** Turns `ai_fraud_scorer` ON (`+500–850ms` latency). FlagGuard catches `P95 > 450ms` and rolls it back.
3. **Scenario 3 — Safe Progressive Canary:** Steps `express_shipping_banner` through `10% → 25% → 50% → 100%` via a dedicated `canary_express_shipping_banner` `PERCENTAGE_SPLIT` segment.
4. **Scenario 4 — Multivariate Flag Rollout Safety:** Splits multivariate flag `checkout_cta_experiment` 50/50 between `control` and `one_click_pay`. FlagGuard isolates the `one_click_pay` cohort's operational failure (`~42%` 502 vs `0%` on `control`) and drops ONLY `one_click_pay` to `0%`, keeping `control` live.
5. **Scenario 5 — Alertmanager Webhook:** Fires a Prometheus Alertmanager payload at `/api/webhooks/alert` for instant rollback.

---

## Use in Your Own Node / Express App (`@flagguard/sdk`)

### 1. Install

From a local clone of this repository:

```bash
npm install ./packages/sdk @flagsmith/nodejs
```

Or copy `packages/sdk` into any external repository (zero runtime dependencies):

```bash
npx degit JojoAArtI/flagguard/packages/sdk ./vendor/flagguard-sdk
npm install ./vendor/flagguard-sdk @flagsmith/nodejs
```

### 2. Add 3 Lines of Middleware

```js
import express from 'express';
import { Flagsmith } from '@flagsmith/nodejs';
import { createFlagGuardTracker, extractFlagsmithSnapshot } from '@flagguard/sdk';

const app = express();
const flagsmith = new Flagsmith({ environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY });
const tracker = createFlagGuardTracker({ serviceName: 'checkout-api' });

app.use(tracker.middleware((req) => req.flagsmithSnapshot));
app.get('/metrics', tracker.metricsHandler());

app.post('/checkout', async (req, res) => {
  const flags = await flagsmith.getIdentityFlags(req.headers['x-user-id'] || 'anon');
  req.flagsmithSnapshot = extractFlagsmithSnapshot(flags, ['new_checkout_v2', 'checkout_cta_experiment']);
  res.json({ ok: true });
});
```

---

## Terminal CLI & CI/CD Rollout Gate (`cli/flagguard.mjs`)

```bash
# Optional when targeting a secured/remote FlagGuard instance:
export FLAGGUARD_URL=http://localhost:3000
export FLAGGUARD_API_KEY=<your-flagguard-api-key>

# Verify Flagsmith + FlagGuard connectivity (auto-discovers project & environment IDs)
node cli/flagguard.mjs init

# Show live telemetry, flag states, multivariate allocations, and incidents
node cli/flagguard.mjs status

# Attach a guardrail (boolean or specific multivariate variant)
node cli/flagguard.mjs guard --flag checkout_cta_experiment --variant one_click_pay --max-error 5 --max-latency 450

# Run a progressive canary rollout and exit 0 on 100% or exit 1 on auto-rollback (CI/CD gate)
node cli/flagguard.mjs rollout --flag express_shipping_banner --steps 10,25,50,100 --interval 8

# Stream live telemetry in the terminal
node cli/flagguard.mjs watch
```

---

## Running Tests & Verification

```bash
# FlagGuard evaluator, Flagsmith attach metadata discovery, Prometheus/JSON parser, alert webhook, and SSRF/HMAC security tests
cd flagguard && npm test

# @flagguard/sdk & CLI argument parser tests
node --test packages/sdk/sdk.test.mjs
```

---

## How Flagsmith Is Integrated

| Component | Flagsmith Integration |
| :--- | :--- |
| **[seed/seed.mjs](./seed/seed.mjs)** | Uses Flagsmith Management API to auto-provision organisation, project, Master & Server SDK keys, standard flags, multivariate flag (`checkout_cta_experiment`), `PERCENTAGE_SPLIT` segment, and `FLAG_UPDATED` webhook. |
| **[demo-app/src/server.mjs](./demo-app/src/server.mjs)** | Uses `@flagsmith/nodejs` (`9.5.0`) with `enableLocalEvaluation: true` and `getIdentityFlags(userId)`, emitting per-flag & per-variant cohort telemetry. |
| **[packages/sdk/index.mjs](./packages/sdk/index.mjs)** | Zero-dependency `@flagguard/sdk` middleware wrapping `@flagsmith/nodejs` evaluations for automatic per-flag cohort metrics in any Node app. |
| **[flagguard/src/lib/flagsmith-admin.ts](./flagguard/src/lib/flagsmith-admin.ts)** | Auto-discovers `projectId`/`environmentId` on attach, calls `PATCH /api/v1/environments/{key}/featurestates/{id}/` for flag kill switches, `PUT` with `multivariate_feature_state_values` to zero out failing variants, and manages per-flag `canary_<flag>` `PERCENTAGE_SPLIT` segments. |
| **[flagguard/src/app/api/webhooks/flagsmith/route.ts](./flagguard/src/app/api/webhooks/flagsmith/route.ts)** | Verifies `X-Flagsmith-Signature` HMAC-SHA256 on `FLAG_UPDATED` events, syncs DynamoDB Edge Cache, and plots events on the telemetry chart. |

---

## Deploying to AWS EC2 (Optional)

```powershell
# PowerShell (after `aws login` or `aws configure`)
.\deploy\aws\deploy-ec2.ps1
.\deploy\aws\provision-aws-native.ps1 -Region ap-south-1 -InstanceId <EC2_INSTANCE_ID> -PublicIp <EC2_PUBLIC_IP> -FlagsmithEnvKey <ENV_KEY>
```

> **Security note:** Never commit `*.pem` SSH keys or `.env` files to Git. Both are excluded in [`.gitignore`](./.gitignore) — keep any generated `.pem` file outside your repository before pushing.
