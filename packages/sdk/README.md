# `@flagguard/sdk`

Zero-dependency telemetry & per-flag cohort attribution middleware for apps using `@flagsmith/nodejs` and **FlagGuard**.

## 1. Install

From a local clone of the FlagGuard repository:

```bash
npm install ./packages/sdk @flagsmith/nodejs
```

Or copy `packages/sdk/index.mjs` directly into your project (it has zero external runtime dependencies):

```bash
npx degit JojoAArtI/flagguard/packages/sdk ./vendor/flagguard-sdk
npm install ./vendor/flagguard-sdk @flagsmith/nodejs
```

## 2. 3-Line Integration (Express / Node.js)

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

  // Your handler logic...
  res.json({ ok: true });
});
```

Point FlagGuard's **Integrations → Telemetry Source** at `http://your-app:port/metrics?format=json` (or Prometheus `/metrics`). FlagGuard automatically receives both service-wide metrics and **per-flag / per-variant cohorts** for causal rollback isolation.
