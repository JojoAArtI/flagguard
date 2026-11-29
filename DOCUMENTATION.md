# FlagGuard — Complete Project Documentation

**FlagGuard** is an open-source **guarded rollout, per-flag cohort attribution, edge-sync, and automatic rollback control plane** built around **self-hosted Flagsmith**.

It closes three real production gaps for teams running self-hosted Flagsmith:
1. **No built-in metric-triggered kill switches or automated progressive canary stepping:** FlagGuard monitors HTTP JSON, Prometheus (custom or standard gauges), or AWS CloudWatch — and also receives push alerts from CloudWatch Alarms (via AWS SNS), Prometheus Alertmanager, and Grafana — to automatically disable broken flags or step `PERCENTAGE_SPLIT` segments (`canary_<flag>`).
2. **No per-flag or multivariate failure isolation:** When paired with `@flagguard/sdk` (or cohort metrics), FlagGuard isolates failures to the exact offending flag or multivariate variant (`checkout_cta_experiment:one_click_pay` vs `control`) and zeroes out only the broken variant while keeping `control` and other healthy flags untouched.
3. **Serverless Flagsmith API latency & database load:** FlagGuard syncs Flagsmith flag states into an **AWS DynamoDB Edge Cache** (`flagguard-edge-cache`) on every `FLAG_UPDATED` webhook, toggle, canary step, and rollback so AWS Lambda functions query flags via `QueryCommand` without hitting Flagsmith's Django backend on every request.

---

## 1. Architecture Overview

```mermaid
flowchart LR
  FS["Self-Hosted Flagsmith<br/>(:8000 + Postgres + Task Processor)"] -->|"FLAG_UPDATED<br/>HMAC-SHA256 Webhook"| FG["FlagGuard Control Plane<br/>(:3000 Next.js + Engine)"]
  FG -->|"Sync Flag States<br/>(PutItem)"| DDB["AWS DynamoDB<br/>(flagguard-edge-cache)"]
  LMB["AWS Lambda<br/>(flagshop-checkout-prod)"] -->|"QueryCommand (~6-13ms)"| DDB
  LMB -->|"Fallback Read"| FS
  LMB -->|"High-Res Metrics<br/>(PutMetricData)"| CW["AWS CloudWatch<br/>(FlagGuard/Workloads)"]
  CW -->|"Polls Metrics (2.5s)"| FG
  CW -->|"Threshold Breached<br/>(PutMetricAlarm)"| SNS["AWS SNS Topic<br/>(flagguard-rollbacks)"]
  SNS -->|"Signed Alert Webhook<br/>(/api/webhooks/alert)"| FG
  FG -->|"Auto-Disable Flag, Zero Variant &<br/>% Canary Step (Admin API)"| FS
  FG -->|"Audit Events<br/>(PutEvents)"| EB["AWS EventBridge<br/>(flagguard-events)"]
  FG -->|"Incident Alerts"| NOTIF["Slack / Discord / Webhook"]
```

### Dual-Path Protection Loop
1. **Engine Telemetry Loop (`engine.ts` + `evaluator.ts`, every 2.5s):** Polls the configured metric source (`http_json`, `prometheus`, or `cloudwatch`), evaluates per-flag/variant cohorts or change-correlated baselines (`consecutiveBreachesRequired`), disables the offending flag or zeroes out the failing multivariate variant, resets any active canary, updates DynamoDB, logs an `IncidentRecord` with causal evidence, and publishes to EventBridge.
2. **Event-Driven CloudWatch / Alertmanager / SNS Rollback:** Binding a flag to an AWS Lambda or ECS service provisions a CloudWatch Alarm (`FlagGuard/Workloads` 10s or native `AWS/Lambda` `Errors`) wired to SNS topic `flagguard-rollbacks`, pushing directly to `/api/webhooks/alert` for instant rollback.

---

## 2. Repository Structure

```text
d:\flagguard
├── LICENSE                               # MIT License
├── docker-compose.yml                    # Isolated local demo stack (Postgres, Flagsmith, Seed, Demo App, FlagGuard)
├── docker-compose.flagguard.yml          # Standalone attach mode (enforces auth + auto-discovers Flagsmith IDs)
├── .env.example                          # Environment variable template
├── .github/workflows/flagguard-canary.yml# CI/CD canary rollout gate workflow
├── README.md                             # Quickstart & hackathon overview
├── DOCUMENTATION.md                      # Complete technical reference
├── packages/
│   └── sdk/
│       ├── package.json                  # @flagguard/sdk (zero dependencies)
│       ├── index.mjs                     # Per-flag cohort tracker, Express middleware & /metrics handler
│       ├── index.d.ts                    # TypeScript declarations
│       ├── sdk.test.mjs                  # SDK & CLI unit tests
│       └── README.md
├── cli/
│   ├── package.json
│   └── flagguard.mjs                     # CLI (init, status, guard, toggle, rollout --wait, watch)
├── seed/
│   ├── Dockerfile
│   ├── package.json
│   └── seed.mjs                          # Idempotent Flagsmith bootstrapper (boolean + multivariate + webhook)
├── demo-app/
│   ├── Dockerfile                        # Non-root Node 22 container
│   ├── package.json                      # Uses @flagsmith/nodejs ^9.5.0
│   └── src/server.mjs                    # FlagShop checkout service emitting per-flag & variant cohorts
├── lambda/
│   └── flagshop-checkout/
│       ├── package.json
│       └── index.mjs                     # AWS Lambda using DynamoDB QueryCommand + Flagsmith fallback
├── deploy/aws/
│   ├── deploy-ec2.ps1                    # PowerShell EC2 + security + secrets deploy script
│   ├── deploy-ec2.sh                     # Bash EC2 deploy script
│   └── provision-aws-native.ps1          # Provisions DynamoDB, EventBridge, SNS, IAM roles, and Lambda
└── flagguard/
    ├── Dockerfile                        # Multi-stage non-root Next.js container
    ├── next.config.ts                    # Security headers (CSP, XFO, XCTO, Referrer-Policy)
    ├── package.json                      # Next.js 15, React 19, Lucide icons, AWS SDK v3, node:test
    ├── tests/
    │   ├── evaluator.test.ts             # Causal attribution, multivariate rollback & canary tests
    │   ├── flagsmith-admin.test.ts       # Standalone attach metadata discovery & canary segment tests
    │   └── metrics-and-security.test.ts  # JSON/Prometheus cohort parsing, alert parsing, HMAC & SSRF tests
    └── src/
        ├── instrumentation.ts            # Starts FlagGuard background engine on Next.js boot
        ├── app/
        │   ├── page.tsx                  # Control plane UI
        │   └── api/
        │       ├── auth/route.ts         # Admin login/logout (rate-limited, HttpOnly HMAC cookie)
        │       ├── aws/route.ts          # AWS discovery, DynamoDB sync, CloudWatch Alarm binding, Lambda burst
        │       ├── canary/route.ts       # Per-flag progressive PERCENTAGE_SPLIT canary controller
        │       ├── flags/toggle/route.ts # Toggle Flagsmith flags + sync DynamoDB + EventBridge audit
        │       ├── flags/variant/route.ts# Update multivariate variant allocations in Flagsmith
        │       ├── rules/route.ts        # Create / update / delete guardrail rules (supports targetVariant)
        │       ├── settings/route.ts     # Save & test Flagsmith, Prometheus/JSON/CW metrics & webhooks
        │       ├── state/route.ts        # Redacted GET state & engine/simulator POST actions
        │       └── webhooks/
        │           ├── alert/route.ts    # Universal inbound alert bridge (Alertmanager, Grafana, SNS)
        │           └── flagsmith/route.ts# Flagsmith FLAG_UPDATED receiver (HMAC-SHA256 verified)
        ├── components/
        │   ├── AwsTab.tsx                # AWS Control Plane & Alarm Binder (custom or native AWS/Lambda)
        │   ├── CanariesTab.tsx           # Progressive Canary launcher & step progress
        │   ├── DemoDrawer.tsx            # Slide-over Demo Sandbox (5 guided scenarios)
        │   ├── DocsTab.tsx               # Interactive in-app Docs (@flagguard/sdk, attach mode, CLI)
        │   ├── GuardrailsTab.tsx         # Standard & Multivariate flag inventory + guardrail editor
        │   ├── IncidentsTab.tsx          # Forensic incident cards (attribution mode + before/after delta)
        │   ├── IntegrationsTab.tsx       # Flagsmith, configurable Prometheus/CW/JSON & webhook settings
        │   └── TelemetryChart.tsx        # SVG chart correlating 5xx %, P95 latency & Flagsmith events
        └── lib/
            ├── alert-parser.ts           # Pure Alertmanager / Grafana / CloudWatch SNS payload parser
            ├── aws-control-plane.ts      # DynamoDB Query/Put, Lambda/ECS discovery, Alarms, SNS, EventBridge
            ├── engine.ts                 # Background 2.5s evaluator, multivariate rollback & canary stepper
            ├── evaluator.ts              # Pure guardrail & causal attribution decision engine
            ├── flagsmith-admin.ts        # Flagsmith Management API v1 client (metadata discovery, flags, variants, per-flag segments)
            ├── metrics.ts                # Pluggable collectors (http_json, prometheus, cloudwatch)
            ├── metrics-parser.ts         # Pure JSON cohort & configurable Prometheus parser
            ├── notifier.ts               # SSRF-safe Slack, Discord & custom webhook incident notifications
            ├── security-core.ts          # Timing-safe HMAC, SSRF IP/DNS guard, rate limiter
            ├── security.ts               # Session HMAC cookie & Bearer API key auth helpers
            ├── store.ts                  # File-backed persistent state singleton
            └── types.ts                  # Shared TypeScript interfaces
```

---

## 3. REST API Reference

All mutating endpoints (`POST`, `DELETE`) require either an authenticated `flagguard_session` cookie or `Authorization: Bearer <FLAGGUARD_API_KEY>` when auth env vars are configured.

| Method & Path | Auth | Description |
| :--- | :--- | :--- |
| `GET /api/auth` | Public | Returns `{ authConfigured, authenticated }` |
| `POST /api/auth` | Public (10 req/min) | `{ password }` to sign in, or `{ action: "logout" }` |
| `GET /api/state` | Public (Redacted) / Full when authed | Returns flags, telemetry history, cohorts, rules, canaries, AWS state, incidents, and events |
| `POST /api/state` | Admin | `{ action: "toggle_simulator" \| "toggle_engine" \| "trigger_tick" \| "clear_incidents" }` |
| `POST /api/flags/toggle` | Admin | `{ featureName, enabled }` — toggles Flagsmith flag, syncs DynamoDB, emits EventBridge event |
| `POST /api/flags/variant` | Admin | `{ featureName, variant, percentageAllocation }` — adjusts multivariate variant weights in Flagsmith |
| `POST /api/rules` | Admin | Create/update `GuardRule` (supports optional `targetVariant`) |
| `DELETE /api/rules?id=...` | Admin | Deletes a guardrail rule |
| `POST /api/canary` | Admin | `{ action: "start" \| "stop" \| "reset", featureName, steps?, stepIntervalSeconds? }` |
| `DELETE /api/canary?id=...` | Admin | Deletes a canary rollout record |
| `GET /api/aws` | Admin | Scans Lambda/ECS workloads, CloudWatch Alarms, and DynamoDB `QueryCommand` items |
| `POST /api/aws` | Admin | `{ action: "discover" \| "sync_edge" \| "invoke_lambda" \| "bind" \| "unbind", metricMode?, ... }` |
| `POST /api/settings` | Admin | Updates & tests Flagsmith connection, custom Prometheus/JSON/CW config, and alert webhooks |
| `POST /api/webhooks/flagsmith` | `X-Flagsmith-Signature` HMAC | Ingests Flagsmith `FLAG_UPDATED` webhooks and syncs DynamoDB Edge Cache |
| `POST /api/webhooks/alert` | `FLAGGUARD_ALERT_SECRET` or Admin | Accepts Alertmanager, Grafana, CloudWatch SNS, or generic JSON to trigger immediate rollback |

---

## 4. Security Architecture

| Layer | Control Implemented |
| :--- | :--- |
| **Control Plane Auth** | HMAC-SHA256 signed `HttpOnly`, `SameSite=Lax` session cookie (`flagguard_session`) + Bearer `FLAGGUARD_API_KEY`; constant-time `crypto.timingSafeEqual`; login rate-limited (`10 req/min/IP`). |
| **Secret Redaction** | Unauthenticated `GET /api/state` redacts `demoAdminEmail`, `demoAdminPassword`, `environmentApiKey`, `adminAuthHeader`, and Slack/Discord/custom webhook URLs. |
| **SSRF Protection** | `assertSafeOutboundUrl` validates `http:`/`https:`, blocks `169.254.0.0/16` (AWS IMDS), loopback, private RFC1918/IPv6 ranges, and performs DNS resolution checks before fetching. SNS `SubscriptionConfirmation` accepts only `https://sns.*.amazonaws.com/`. |
| **Webhook Integrity** | Flagsmith webhooks verify `X-Flagsmith-Signature` HMAC-SHA256 against the raw body. `/api/webhooks/alert` enforces `FLAGGUARD_ALERT_SECRET` and rate limits (`30 req/min/IP`). |
| **HTTP Security Headers** | `next.config.ts` sets `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Content-Security-Policy` (`frame-ancestors 'none'`). |
| **AWS & Container Hardening** | EC2 enforces IMDSv2, least-privilege IAM roles, restricted SSH `/32`, and non-root container users (`nextjs`, `node`). |

---

## 5. Automated Testing

```bash
cd flagguard
npm test
npm run build
```
And from the repo root:
```bash
node --test packages/sdk/sdk.test.mjs
```
