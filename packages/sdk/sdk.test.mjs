import test from 'node:test';
import assert from 'node:assert/strict';
import { createFlagGuardTracker, extractFlagsmithSnapshot } from './index.mjs';
import { parseArgs } from '../../cli/flagguard.mjs';

test('createFlagGuardTracker records per-flag & multivariate cohorts and exports JSON + Prometheus', () => {
  const tracker = createFlagGuardTracker({ serviceName: 'checkout-svc', windowMs: 30_000 });

  tracker.record({
    status: 200,
    latencyMs: 50,
    flags: { new_checkout_v2: false, checkout_cta_experiment: 'control' },
  });
  tracker.record({
    status: 502,
    latencyMs: 260,
    flags: { new_checkout_v2: true, checkout_cta_experiment: 'one_click_pay' },
  });

  const snap = tracker.getMetricsSnapshot();
  assert.equal(snap.totalRequests, 2);
  assert.equal(snap.errors5xx, 1);
  assert.equal(snap.errorRatePct, 50);
  assert.equal(snap.cohorts['checkout_cta_experiment:control'].errorRatePct, 0);
  assert.equal(snap.cohorts['checkout_cta_experiment:one_click_pay'].errorRatePct, 100);

  const prom = tracker.toPrometheusText();
  assert.match(prom, /flagguard_error_rate_pct 50/);
  assert.match(prom, /flagguard_flag_error_rate_pct\{flag="checkout_cta_experiment",variant="one_click_pay"\} 100/);
});

test('extractFlagsmithSnapshot normalizes enabled flags and multivariate values', () => {
  const fakeFlags = {
    isFeatureEnabled: (name) => name !== 'off_flag',
    getFeatureValue: (name) => (name === 'exp_flag' ? 'one_click_pay' : null),
  };
  const snap = extractFlagsmithSnapshot(fakeFlags, ['off_flag', 'on_flag', 'exp_flag']);
  assert.deepEqual(snap, {
    off_flag: false,
    on_flag: true,
    exp_flag: 'one_click_pay',
  });
});

test('CLI parseArgs extracts flags and boolean switches', () => {
  const parsed = parseArgs(['--flag', 'express_shipping_banner', '--steps', '10,50,100', '--no-wait']);
  assert.equal(parsed.flag, 'express_shipping_banner');
  assert.equal(parsed.steps, '10,50,100');
  assert.equal(parsed['no-wait'], 'true');
});
