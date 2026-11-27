import type {
  AttributionMode,
  BaselineDelta,
  CanaryRollout,
  CohortMetricSlice,
  FlagEvent,
  FlagStateSummary,
  GuardRule,
  MetricSample,
} from './types';

export interface RuleRollbackDecision {
  rule: GuardRule;
  targetFlag: FlagStateSummary;
  rollbackMode: 'disable_flag' | 'zero_variant';
  variantToZero?: string;
  observedErrorRatePct: number;
  observedP95LatencyMs: number;
  reason: string;
  attributionMode: AttributionMode;
  attributionEvidence: string;
  baselineDelta?: BaselineDelta;
}

/**
 * Computes pre-toggle vs current telemetry delta for a flag using recent FLAG_ENABLED /
 * WEBHOOK_RECEIVED / CANARY_STEP events so incidents show causal before-and-after impact.
 */
export function computeBaselineDelta(
  telemetryHistory: MetricSample[],
  events: FlagEvent[],
  featureName: string,
  currentSample: MetricSample
): BaselineDelta | undefined {
  if (telemetryHistory.length < 2) return undefined;

  const latestChange = events.find(
    (e) =>
      e.featureName === featureName &&
      (e.type === 'FLAG_ENABLED' || e.type === 'CANARY_STEP' || e.type === 'WEBHOOK_RECEIVED')
  );
  if (!latestChange) return undefined;

  const changeTs = new Date(latestChange.timestamp).getTime();
  const preSamples = telemetryHistory
    .filter((s) => new Date(s.timestamp).getTime() < changeTs)
    .slice(-5);

  if (preSamples.length === 0) return undefined;

  const avgErr = preSamples.reduce((sum, s) => sum + s.errorRatePct, 0) / preSamples.length;
  const avgP95 = preSamples.reduce((sum, s) => sum + s.p95LatencyMs, 0) / preSamples.length;

  return {
    beforeErrorPct: Number(avgErr.toFixed(2)),
    afterErrorPct: currentSample.errorRatePct,
    beforeP95Ms: Number(avgP95.toFixed(1)),
    afterP95Ms: currentSample.p95LatencyMs,
  };
}

function getLatestChangeTimestamp(events: FlagEvent[], featureName: string): number {
  const evt = events.find(
    (e) =>
      e.featureName === featureName &&
      (e.type === 'FLAG_ENABLED' || e.type === 'CANARY_STEP' || e.type === 'WEBHOOK_RECEIVED')
  );
  return evt ? new Date(evt.timestamp).getTime() : 0;
}

function findMatchingCohorts(
  sample: MetricSample,
  featureName: string
): CohortMetricSlice[] {
  if (!sample.cohorts) return [];
  return Object.values(sample.cohorts).filter((c) => c.flagName === featureName);
}

/**
 * Evaluates all armed GuardRules against the latest MetricSample.
 * Uses per-flag / per-variant cohorts when available, and falls back to
 * change-recency correlation so innocent flags are spared during a spike.
 */
export function evaluateGuardRulesTick(params: {
  rules: GuardRule[];
  liveFlags: FlagStateSummary[];
  sample: MetricSample;
  telemetryHistory: MetricSample[];
  events: FlagEvent[];
  nowMs?: number;
}): RuleRollbackDecision[] {
  const { rules, liveFlags, sample, telemetryHistory, events, nowMs = Date.now() } = params;
  const decisions: RuleRollbackDecision[] = [];

  // Identify recently activated guarded flags (within 120s) for global-metric attribution
  const recentWindowMs = 120_000;
  const activeGuardedFlags = rules.filter((r) => {
    if (!r.enabled) return false;
    const f = liveFlags.find((lf) => lf.name === r.featureName);
    return Boolean(f && f.enabled);
  });

  const recentlyChangedFlags = new Set(
    activeGuardedFlags
      .filter((r) => {
        const ts = getLatestChangeTimestamp(events, r.featureName);
        return ts > 0 && nowMs - ts <= recentWindowMs;
      })
      .map((r) => r.featureName)
  );

  for (const rule of rules) {
    if (!rule.enabled) {
      rule.currentBreachStreak = 0;
      continue;
    }

    const targetFlag = liveFlags.find((f) => f.name === rule.featureName);
    if (!targetFlag || !targetFlag.enabled) {
      rule.currentBreachStreak = 0;
      continue;
    }

    const flagCohorts = findMatchingCohorts(sample, rule.featureName);
    const isMultivariate = targetFlag.type === 'MULTIVARIATE' && (targetFlag.variants?.length || 0) > 0;

    // 1. Multivariate variant evaluation (cohort-driven)
    if (isMultivariate) {
      const candidateVariants = (targetFlag.variants || []).filter((v) => {
        if (v.percentageAllocation <= 0) return false;
        if (rule.targetVariant && rule.targetVariant !== '*' && rule.targetVariant !== 'all_variants') {
          return v.value === rule.targetVariant;
        }
        return true;
      });

      let breachedVariant: { variant: string; cohort: CohortMetricSlice } | null = null;
      for (const v of candidateVariants) {
        const cohort = flagCohorts.find((c) => c.variant === v.value);
        if (!cohort || cohort.requests < rule.minSampleRequests) continue;
        if (cohort.errorRatePct > rule.maxErrorRatePct || cohort.p95LatencyMs > rule.maxP95LatencyMs) {
          breachedVariant = { variant: v.value, cohort };
          break;
        }
      }

      if (breachedVariant) {
        rule.currentBreachStreak += 1;
        if (rule.currentBreachStreak >= rule.consecutiveBreachesRequired && rule.autoRollback) {
          const { variant, cohort } = breachedVariant;
          const controlCohort = flagCohorts.find((c) => c.variant === 'control' || c.variant === String(targetFlag.value));
          const reasons: string[] = [];
          if (cohort.errorRatePct > rule.maxErrorRatePct) {
            reasons.push(`variant "${variant}" 5xx ${cohort.errorRatePct}% > ${rule.maxErrorRatePct}%`);
          }
          if (cohort.p95LatencyMs > rule.maxP95LatencyMs) {
            reasons.push(`variant "${variant}" p95 ${cohort.p95LatencyMs}ms > ${rule.maxP95LatencyMs}ms`);
          }
          const evidence = controlCohort
            ? `Variant "${variant}" (${cohort.errorRatePct}% 5xx, ${cohort.p95LatencyMs}ms P95, n=${cohort.requests}) vs "${controlCohort.variant}" (${controlCohort.errorRatePct}% 5xx, ${controlCohort.p95LatencyMs}ms P95, n=${controlCohort.requests})`
            : `Variant "${variant}" isolated cohort breached (${cohort.errorRatePct}% 5xx, ${cohort.p95LatencyMs}ms P95, n=${cohort.requests})`;

          decisions.push({
            rule,
            targetFlag,
            rollbackMode: 'zero_variant',
            variantToZero: variant,
            observedErrorRatePct: cohort.errorRatePct,
            observedP95LatencyMs: cohort.p95LatencyMs,
            reason: reasons.join(' and '),
            attributionMode: 'cohort_isolated',
            attributionEvidence: evidence,
            baselineDelta: computeBaselineDelta(telemetryHistory, events, rule.featureName, sample),
          });
        }
        continue;
      }

      // If multivariate flag has cohort data and all active variants are healthy, reset streak
      if (flagCohorts.length > 0) {
        rule.currentBreachStreak = 0;
        continue;
      }
    }

    // 2. Boolean flag evaluation: prefer cohort isolation when both ON and OFF slices exist
    const onCohort = flagCohorts.find((c) => c.variant === 'true' || c.variant === 'on');
    const offCohort = flagCohorts.find((c) => c.variant === 'false' || c.variant === 'off');

    let observedErr = sample.errorRatePct;
    let observedP95 = sample.p95LatencyMs;
    let observedCount = sample.totalRequests;
    let attributionMode: AttributionMode = 'global_threshold';
    let attributionEvidence = `Service-wide telemetry (${sample.errorRatePct}% 5xx, ${sample.p95LatencyMs}ms P95 across ${sample.totalRequests} reqs)`;

    if (onCohort && onCohort.requests >= rule.minSampleRequests) {
      observedErr = onCohort.errorRatePct;
      observedP95 = onCohort.p95LatencyMs;
      observedCount = onCohort.requests;

      if (offCohort && offCohort.requests > 0) {
        const errDelta = onCohort.errorRatePct - offCohort.errorRatePct;
        const latDelta = onCohort.p95LatencyMs - offCohort.p95LatencyMs;
        // If OFF cohort is simultaneously failing just as badly, this flag is likely innocent
        const offAlsoBreaching =
          offCohort.errorRatePct > rule.maxErrorRatePct && errDelta < 5 &&
          offCohort.p95LatencyMs > rule.maxP95LatencyMs && latDelta < 100;
        if (offAlsoBreaching) {
          rule.currentBreachStreak = 0;
          continue;
        }
        attributionMode = 'cohort_isolated';
        attributionEvidence = `Cohort ${rule.featureName}=ON (${onCohort.errorRatePct}% 5xx, ${onCohort.p95LatencyMs}ms P95, n=${onCohort.requests}) vs OFF (${offCohort.errorRatePct}% 5xx, ${offCohort.p95LatencyMs}ms P95, n=${offCohort.requests})`;
      } else {
        // ON cohort exists (100% traffic has this flag ON). Check change correlation if multiple flags are ON.
        const delta = computeBaselineDelta(telemetryHistory, events, rule.featureName, sample);
        if (
          recentlyChangedFlags.size > 0 &&
          !recentlyChangedFlags.has(rule.featureName) &&
          activeGuardedFlags.length > 1
        ) {
          // Spare innocent flag that was already healthy before another flag flipped
          rule.currentBreachStreak = 0;
          continue;
        }
        if (recentlyChangedFlags.has(rule.featureName)) {
          attributionMode = 'change_correlated';
          attributionEvidence = delta
            ? `${rule.featureName} enabled recently; 5xx shifted ${delta.beforeErrorPct}% → ${delta.afterErrorPct}%, P95 ${delta.beforeP95Ms}ms → ${delta.afterP95Ms}ms`
            : `${rule.featureName} was the most recently enabled guarded flag before threshold breach`;
        } else {
          attributionMode = 'cohort_isolated';
          attributionEvidence = `Cohort ${rule.featureName}=ON (${onCohort.errorRatePct}% 5xx, ${onCohort.p95LatencyMs}ms P95, n=${onCohort.requests})`;
        }
      }
    } else {
      if (observedCount < rule.minSampleRequests) {
        continue;
      }
      if (
        recentlyChangedFlags.size > 0 &&
        !recentlyChangedFlags.has(rule.featureName) &&
        activeGuardedFlags.length > 1
      ) {
        rule.currentBreachStreak = 0;
        continue;
      }
      if (recentlyChangedFlags.has(rule.featureName)) {
        attributionMode = 'change_correlated';
        const delta = computeBaselineDelta(telemetryHistory, events, rule.featureName, sample);
        attributionEvidence = delta
          ? `${rule.featureName} flipped right before degradation (${delta.beforeErrorPct}% → ${delta.afterErrorPct}% 5xx, ${delta.beforeP95Ms}ms → ${delta.afterP95Ms}ms P95)`
          : `${rule.featureName} changed within the attribution window prior to threshold breach`;
      }
    }

    const errorBreach = observedErr > rule.maxErrorRatePct;
    const latencyBreach = observedP95 > rule.maxP95LatencyMs;

    if (errorBreach || latencyBreach) {
      rule.currentBreachStreak += 1;
      if (rule.currentBreachStreak >= rule.consecutiveBreachesRequired && rule.autoRollback) {
        const reasons: string[] = [];
        if (errorBreach) {
          reasons.push(`5xx error rate ${observedErr}% > ${rule.maxErrorRatePct}%`);
        }
        if (latencyBreach) {
          reasons.push(`p95 latency ${observedP95}ms > ${rule.maxP95LatencyMs}ms`);
        }

        decisions.push({
          rule,
          targetFlag,
          rollbackMode: 'disable_flag',
          observedErrorRatePct: observedErr,
          observedP95LatencyMs: observedP95,
          reason: reasons.join(' and '),
          attributionMode,
          attributionEvidence,
          baselineDelta: computeBaselineDelta(telemetryHistory, events, rule.featureName, sample),
        });
      }
    } else {
      rule.currentBreachStreak = 0;
    }
  }

  return decisions;
}

/**
 * Determines whether a running canary rollout should advance to its next percentage step,
 * honoring the feature's configured GuardRule thresholds (defaulting to 5% / 450ms).
 */
export function canCanaryAdvance(params: {
  canary: CanaryRollout;
  sample: MetricSample;
  guardRules: GuardRule[];
  nowMs?: number;
}): boolean {
  const { canary, sample, guardRules, nowMs = Date.now() } = params;
  if (canary.status !== 'running') return false;

  const lastStepMs = canary.lastSteppedAt ? new Date(canary.lastSteppedAt).getTime() : 0;
  const elapsedSec = (nowMs - lastStepMs) / 1000;
  if (elapsedSec < canary.stepIntervalSeconds) return false;

  const rule = guardRules.find((r) => r.featureName === canary.featureName && r.enabled);
  const maxErr = rule?.maxErrorRatePct ?? 5;
  const maxP95 = rule?.maxP95LatencyMs ?? 450;

  const cohorts = findMatchingCohorts(sample, canary.featureName);
  const onCohort = cohorts.find((c) => c.variant === 'true' || c.variant === 'on');
  const errPct = onCohort && onCohort.requests > 0 ? onCohort.errorRatePct : sample.errorRatePct;
  const p95Ms = onCohort && onCohort.requests > 0 ? onCohort.p95LatencyMs : sample.p95LatencyMs;

  return errPct <= maxErr && p95Ms <= maxP95;
}
