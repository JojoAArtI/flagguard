import test from 'node:test';
import assert from 'node:assert/strict';
import { canCanaryAdvance, evaluateGuardRulesTick } from '../src/lib/evaluator.ts';
import type { CanaryRollout, FlagEvent, FlagStateSummary, GuardRule, MetricSample } from '../src/lib/types.ts';

function makeFlag(overrides: Partial<FlagStateSummary>): FlagStateSummary {
  return {
    featureId: 1,
    featureStateId: 10,
    name: 'new_checkout_v2',
    description: '',
    enabled: true,
    value: 'v2',
    type: 'STANDARD',
    ...overrides,
  };
}

function makeRule(overrides: Partial<GuardRule>): GuardRule {
  return {
    id: 'rule-1',
    featureName: 'new_checkout_v2',
    maxErrorRatePct: 5,
    maxP95LatencyMs: 450,
    minSampleRequests: 3,
    consecutiveBreachesRequired: 2,
    enabled: true,
    autoRollback: true,
    currentBreachStreak: 0,
    lastTriggeredAt: null,
    ...overrides,
  };
}

test('isolates and rolls back only the broken multivariate variant while preserving control', () => {
  const mvFlag = makeFlag({
    featureId: 4,
    featureStateId: 40,
    name: 'checkout_cta_experiment',
    value: 'control',
    type: 'MULTIVARIATE',
    variants: [
      { optionId: 101, value: 'one_click_pay', percentageAllocation: 50 },
    ],
  });

  const rule = makeRule({
    id: 'rule-mv',
    featureName: 'checkout_cta_experiment',
    targetVariant: 'one_click_pay',
    consecutiveBreachesRequired: 2,
  });

  const sample: MetricSample = {
    timestamp: new Date().toISOString(),
    errorRatePct: 21,
    p95LatencyMs: 280,
    avgLatencyMs: 130,
    totalRequests: 24,
    errors5xx: 5,
    source: 'http_json',
    cohorts: {
      'checkout_cta_experiment:control': {
        key: 'checkout_cta_experiment:control',
        flagName: 'checkout_cta_experiment',
        variant: 'control',
        requests: 12,
        errors5xx: 0,
        errorRatePct: 0,
        p95LatencyMs: 65,
        avgLatencyMs: 45,
      },
      'checkout_cta_experiment:one_click_pay': {
        key: 'checkout_cta_experiment:one_click_pay',
        flagName: 'checkout_cta_experiment',
        variant: 'one_click_pay',
        requests: 12,
        errors5xx: 5,
        errorRatePct: 41.67,
        p95LatencyMs: 310,
        avgLatencyMs: 215,
      },
    },
  };

  // First breach increments streak without rolling back
  const tick1 = evaluateGuardRulesTick({
    rules: [rule],
    liveFlags: [mvFlag],
    sample,
    telemetryHistory: [sample],
    events: [],
  });
  assert.equal(tick1.length, 0);
  assert.equal(rule.currentBreachStreak, 1);

  // Second consecutive breach rolls back ONLY one_click_pay
  const tick2 = evaluateGuardRulesTick({
    rules: [rule],
    liveFlags: [mvFlag],
    sample,
    telemetryHistory: [sample, sample],
    events: [],
  });
  assert.equal(tick2.length, 1);
  assert.equal(tick2[0].rollbackMode, 'zero_variant');
  assert.equal(tick2[0].variantToZero, 'one_click_pay');
  assert.equal(tick2[0].attributionMode, 'cohort_isolated');
  assert.match(tick2[0].attributionEvidence, /one_click_pay/);
});

test('change-correlated attribution spares innocent longstanding flag when culprit flips', () => {
  const now = Date.now();
  const innocentFlag = makeFlag({ featureId: 1, name: 'express_shipping_banner', enabled: true });
  const culpritFlag = makeFlag({ featureId: 2, name: 'new_checkout_v2', enabled: true });

  const innocentRule = makeRule({
    id: 'r-innocent',
    featureName: 'express_shipping_banner',
    consecutiveBreachesRequired: 1,
  });
  const culpritRule = makeRule({
    id: 'r-culprit',
    featureName: 'new_checkout_v2',
    consecutiveBreachesRequired: 1,
  });

  const beforeTs = new Date(now - 20_000).toISOString();
  const toggleTs = new Date(now - 5_000).toISOString();
  const afterTs = new Date(now).toISOString();

  const healthySample: MetricSample = {
    timestamp: beforeTs,
    errorRatePct: 0,
    p95LatencyMs: 60,
    avgLatencyMs: 42,
    totalRequests: 20,
    errors5xx: 0,
    source: 'http_json',
  };

  const brokenSample: MetricSample = {
    timestamp: afterTs,
    errorRatePct: 32,
    p95LatencyMs: 240,
    avgLatencyMs: 140,
    totalRequests: 20,
    errors5xx: 6,
    source: 'http_json',
  };

  const events: FlagEvent[] = [
    {
      id: 'evt-1',
      timestamp: toggleTs,
      type: 'FLAG_ENABLED',
      featureName: 'new_checkout_v2',
      message: 'new_checkout_v2 enabled',
      actor: 'flagsmith',
    },
  ];

  const decisions = evaluateGuardRulesTick({
    rules: [innocentRule, culpritRule],
    liveFlags: [innocentFlag, culpritFlag],
    sample: brokenSample,
    telemetryHistory: [healthySample, brokenSample],
    events,
    nowMs: now,
  });

  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].rule.featureName, 'new_checkout_v2');
  assert.equal(decisions[0].attributionMode, 'change_correlated');
  assert.equal(decisions[0].baselineDelta?.beforeErrorPct, 0);
  assert.equal(decisions[0].baselineDelta?.afterErrorPct, 32);
  assert.equal(innocentRule.currentBreachStreak, 0);
});

test('resets breach streak on recovery and respects minSampleRequests', () => {
  const flag = makeFlag({ name: 'ai_fraud_scorer', enabled: true });
  const rule = makeRule({
    featureName: 'ai_fraud_scorer',
    minSampleRequests: 5,
    consecutiveBreachesRequired: 2,
  });

  const lowTrafficBad: MetricSample = {
    timestamp: new Date().toISOString(),
    errorRatePct: 50,
    p95LatencyMs: 900,
    avgLatencyMs: 700,
    totalRequests: 2,
    errors5xx: 1,
    source: 'http_json',
  };

  const resLow = evaluateGuardRulesTick({
    rules: [rule],
    liveFlags: [flag],
    sample: lowTrafficBad,
    telemetryHistory: [lowTrafficBad],
    events: [],
  });
  assert.equal(resLow.length, 0);
  assert.equal(rule.currentBreachStreak, 0);

  const highTrafficBad = { ...lowTrafficBad, totalRequests: 10, errors5xx: 5 };
  evaluateGuardRulesTick({
    rules: [rule],
    liveFlags: [flag],
    sample: highTrafficBad,
    telemetryHistory: [highTrafficBad],
    events: [],
  });
  assert.equal(rule.currentBreachStreak, 1);

  const recovered: MetricSample = { ...highTrafficBad, errorRatePct: 0, p95LatencyMs: 70, errors5xx: 0 };
  const resRec = evaluateGuardRulesTick({
    rules: [rule],
    liveFlags: [flag],
    sample: recovered,
    telemetryHistory: [highTrafficBad, recovered],
    events: [],
  });
  assert.equal(resRec.length, 0);
  assert.equal(rule.currentBreachStreak, 0);
});

test('canCanaryAdvance uses flag GuardRule thresholds instead of hardcoded constants', () => {
  const now = Date.now();
  const canary: CanaryRollout = {
    id: 'c1',
    featureName: 'express_shipping_banner',
    steps: [10, 25, 50, 100],
    currentStepIndex: 0,
    currentPercentage: 10,
    stepIntervalSeconds: 5,
    status: 'running',
    lastSteppedAt: new Date(now - 6000).toISOString(),
    startedAt: new Date(now - 6000).toISOString(),
  };

  const strictRule = makeRule({
    featureName: 'express_shipping_banner',
    maxErrorRatePct: 1,
    maxP95LatencyMs: 200,
  });

  const sample: MetricSample = {
    timestamp: new Date(now).toISOString(),
    errorRatePct: 2.5,
    p95LatencyMs: 250,
    avgLatencyMs: 120,
    totalRequests: 30,
    errors5xx: 1,
    source: 'http_json',
  };

  assert.equal(canCanaryAdvance({ canary, sample, guardRules: [strictRule], nowMs: now }), false);
  assert.equal(canCanaryAdvance({ canary, sample, guardRules: [], nowMs: now }), true);
});
