import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { parseInboundAlert } from '../src/lib/alert-parser.ts';
import { parseHttpJsonSample, parsePrometheusSample } from '../src/lib/metrics-parser.ts';
import { assertSafeOutboundUrl, verifyFlagsmithSignature } from '../src/lib/security-core.ts';

test('parseHttpJsonSample parses overall telemetry and cohort breakdown', () => {
  const sample = parseHttpJsonSample({
    errorRatePct: 12.5,
    p95LatencyMs: 310,
    avgLatencyMs: 120,
    totalRequests: 40,
    errors5xx: 5,
    cohorts: {
      'checkout_cta_experiment:one_click_pay': {
        flagName: 'checkout_cta_experiment',
        variant: 'one_click_pay',
        requests: 20,
        errors5xx: 5,
        errorRatePct: 25,
        p95LatencyMs: 350,
        avgLatencyMs: 180,
      },
    },
  });

  assert.equal(sample.errorRatePct, 12.5);
  assert.equal(sample.cohorts?.['checkout_cta_experiment:one_click_pay'].errorRatePct, 25);
});

test('parsePrometheusSample supports custom metric names and labeled cohorts', () => {
  const prom = [
    'custom_err_pct 4.2',
    'custom_p95_ms 215',
    'custom_reqs 100',
    'custom_5xx 4',
    'flagguard_flag_error_rate_pct{flag="new_checkout_v2",variant="true"} 33.3',
    'flagguard_flag_latency_p95_ms{flag="new_checkout_v2",variant="true"} 290',
    'flagguard_flag_requests_total{flag="new_checkout_v2",variant="true"} 12',
  ].join('\n');

  const sample = parsePrometheusSample(prom, {
    type: 'prometheus',
    endpointUrl: 'http://demo-app:4000/metrics',
    promErrorMetric: 'custom_err_pct',
    promLatencyMetric: 'custom_p95_ms',
    promRequestsMetric: 'custom_reqs',
    promErrorsCountMetric: 'custom_5xx',
  });

  assert.equal(sample.errorRatePct, 4.2);
  assert.equal(sample.p95LatencyMs, 215);
  assert.equal(sample.totalRequests, 100);
  assert.equal(sample.cohorts?.['new_checkout_v2:true'].errorRatePct, 33.3);
  assert.equal(sample.cohorts?.['new_checkout_v2:true'].requests, 12);
});

test('parseInboundAlert handles Alertmanager, Grafana, and CloudWatch SNS payloads', () => {
  const am = parseInboundAlert(
    {
      alerts: [{ status: 'firing', labels: { alertname: 'High5xx', flag: 'new_checkout_v2' } }],
    },
    null
  );
  assert.equal(am.source, 'alertmanager');
  assert.equal(am.firing, true);
  assert.equal(am.featureName, 'new_checkout_v2');

  const sns = parseInboundAlert(
    {
      Type: 'Notification',
      Message: JSON.stringify({
        AlarmName: 'flagguard-ai_fraud_scorer-checkout',
        NewStateValue: 'ALARM',
        NewStateReason: 'Threshold crossed',
      }),
    },
    null
  );
  assert.equal(sns.source, 'cloudwatch_sns');
  assert.equal(sns.firing, true);
  assert.equal(sns.featureName, 'ai_fraud_scorer');
});

test('verifyFlagsmithSignature validates HMAC-SHA256 webhook payloads', () => {
  const body = JSON.stringify({ event_type: 'FLAG_UPDATED' });
  const secret = process.env.FLAGGUARD_WEBHOOK_SECRET || 'flagguard-webhook-secret';
  const validSig = crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');

  assert.equal(verifyFlagsmithSignature(body, validSig), true);
  assert.equal(verifyFlagsmithSignature(body, '0'.repeat(64)), false);
  assert.equal(verifyFlagsmithSignature(body, null), false);
});

test('assertSafeOutboundUrl blocks IMDS, loopback, and private RFC1918 ranges', async () => {
  await assert.rejects(() => assertSafeOutboundUrl('http://169.254.169.254/latest/meta-data', true));
  await assert.rejects(() => assertSafeOutboundUrl('http://127.0.0.1:8080/hook', false));
  await assert.rejects(() => assertSafeOutboundUrl('http://10.0.0.5:3000', false));
  const internal = await assertSafeOutboundUrl('http://flagsmith:8000', true);
  assert.equal(internal.hostname, 'flagsmith');
});
