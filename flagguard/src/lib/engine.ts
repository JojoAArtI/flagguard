import {
  discoverAwsWorkloads,
  publishEventBridgeAudit,
  syncFlagsToDynamoEdge,
} from './aws-control-plane';
import { canCanaryAdvance, evaluateGuardRulesTick } from './evaluator';
import {
  fetchEnvironmentFlags,
  setFeatureEnabledByName,
  setFeatureStateEnabled,
  setMultivariateVariantAllocation,
  updateCanarySegmentPercentage,
} from './flagsmith-admin';
import { collectTelemetry } from './metrics';
import { sendIncidentAlerts } from './notifier';
import { getState, refreshBootstrapIntoState, saveState } from './store';
import type { FlagEvent, IncidentRecord } from './types';

const globalForEngine = globalThis as unknown as {
  __flagguardIntervalsStarted?: boolean;
  __flagguardTickBusy?: boolean;
  __flagguardTickCounter?: number;
};

function pushEvent(event: Omit<FlagEvent, 'id'>): void {
  const state = getState();
  state.events.unshift({
    id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...event,
  });
  if (state.events.length > 80) {
    state.events.length = 80;
  }
}

export async function runEngineTick(): Promise<void> {
  if (globalForEngine.__flagguardTickBusy) return;
  globalForEngine.__flagguardTickBusy = true;

  const state = getState();
  const tickNum = (globalForEngine.__flagguardTickCounter = (globalForEngine.__flagguardTickCounter || 0) + 1);

  try {
    refreshBootstrapIntoState();

    // 1. Fetch live flags (including multivariate allocations) from self-hosted Flagsmith
    const prevByName = new Map(state.flags.map((f) => [f.name, f.enabled]));
    const liveFlags = await fetchEnvironmentFlags(state.connection);
    state.flags = liveFlags;

    let anyFlagChanged = false;
    if (prevByName.size > 0) {
      for (const f of liveFlags) {
        const prev = prevByName.get(f.name);
        if (prev !== undefined && prev !== f.enabled) {
          anyFlagChanged = true;
          pushEvent({
            timestamp: new Date().toISOString(),
            type: f.enabled ? 'FLAG_ENABLED' : 'FLAG_DISABLED',
            featureName: f.name,
            message: `${f.name} was ${f.enabled ? 'ENABLED' : 'DISABLED'} in Flagsmith`,
            actor: 'flagsmith',
          });
        }
      }
    }

    // Sync DynamoDB Edge Cache on initial boot, any flag change, or every 6 ticks (~15s)
    if (state.aws.enabled && (anyFlagChanged || !state.aws.lastEdgeSyncAt || tickNum % 6 === 0)) {
      await syncFlagsToDynamoEdge(state.aws, state.connection.environmentApiKey, liveFlags).catch(() => null);
    }

    // Refresh AWS Lambda/ECS discovery & CloudWatch alarm states every 8 ticks (~20s)
    if (state.aws.enabled && (state.aws.discoveredWorkloads.length === 0 || tickNum % 8 === 0)) {
      await discoverAwsWorkloads(state.aws).catch(() => null);
    }

    // 2. Collect telemetry (global + per-flag/per-variant cohorts)
    const sample = await collectTelemetry(state.metricSource, state.aws);
    state.telemetryHistory.push(sample);
    if (state.telemetryHistory.length > 72) {
      state.telemetryHistory.shift();
    }

    // 3. Evaluate Guard Rules with cohort & change-correlation attribution
    const decisions = evaluateGuardRulesTick({
      rules: state.guardRules,
      liveFlags,
      sample,
      telemetryHistory: state.telemetryHistory,
      events: state.events,
    });

    for (const d of decisions) {
      const { rule, targetFlag } = d;
      let actionTaken = '';

      if (d.rollbackMode === 'zero_variant' && d.variantToZero) {
        const updatedFlag = await setMultivariateVariantAllocation(
          state.connection,
          rule.featureName,
          d.variantToZero,
          0
        );
        const idx = liveFlags.findIndex((f) => f.name === rule.featureName);
        if (idx >= 0) liveFlags[idx] = updatedFlag;
        actionTaken = `Rolled back multivariate variant "${d.variantToZero}" -> 0% (100% control) in Flagsmith${
          state.aws.enabled ? ' + DynamoDB Edge Cache' : ''
        }`;
      } else {
        await setFeatureStateEnabled(state.connection, targetFlag.featureStateId, false);
        targetFlag.enabled = false;
        actionTaken = `Auto-disabled "${rule.featureName}" in Flagsmith${
          state.aws.enabled ? ' + DynamoDB Edge Cache' : ''
        }`;
      }

      rule.currentBreachStreak = 0;
      rule.lastTriggeredAt = new Date().toISOString();

      if (state.aws.enabled) {
        await syncFlagsToDynamoEdge(state.aws, state.connection.environmentApiKey, liveFlags).catch(() => null);
        await publishEventBridgeAudit(state.aws, 'FlagRolledBack', {
          featureName: rule.featureName,
          variant: d.variantToZero,
          rollbackMode: d.rollbackMode,
          attributionMode: d.attributionMode,
          attributionEvidence: d.attributionEvidence,
          reason: d.reason,
          source: sample.source,
          errorRatePct: d.observedErrorRatePct,
          p95LatencyMs: d.observedP95LatencyMs,
        });
      }

      for (const canary of state.canaryRollouts) {
        if (canary.featureName === rule.featureName && canary.status === 'running') {
          canary.status = 'rolled_back';
          canary.currentPercentage = 0;
          await updateCanarySegmentPercentage(state.connection, targetFlag.featureId, 0, rule.featureName);
        }
      }

      const incident: IncidentRecord = {
        id: `inc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        featureName: rule.featureName,
        variant: d.variantToZero,
        reason: d.reason,
        errorRatePct: d.observedErrorRatePct,
        p95LatencyMs: d.observedP95LatencyMs,
        actionTaken,
        resolved: true,
        notifiedChannels: [],
        attributionMode: d.attributionMode,
        attributionEvidence: d.attributionEvidence,
        baselineDelta: d.baselineDelta,
      };

      incident.notifiedChannels = await sendIncidentAlerts(state.alerts, incident);
      state.incidents.unshift(incident);
      if (state.incidents.length > 40) state.incidents.length = 40;

      pushEvent({
        timestamp: incident.timestamp,
        type: 'AUTO_ROLLBACK',
        featureName: rule.featureName,
        message: `AUTO-ROLLBACK (${d.attributionMode}): ${actionTaken} — ${d.reason}`,
        actor: 'flagguard-engine',
      });
    }

    // 4. Advance Progressive Canary Rollouts using the flag's own GuardRule thresholds
    for (const canary of state.canaryRollouts) {
      if (canary.status !== 'running') continue;
      const targetFlag = liveFlags.find((f) => f.name === canary.featureName);
      if (!targetFlag) continue;

      if (canCanaryAdvance({ canary, sample, guardRules: state.guardRules })) {
        if (canary.currentStepIndex < canary.steps.length - 1) {
          canary.currentStepIndex += 1;
          const nextPct = canary.steps[canary.currentStepIndex];
          canary.currentPercentage = nextPct;
          canary.lastSteppedAt = new Date().toISOString();

          await updateCanarySegmentPercentage(
            state.connection,
            targetFlag.featureId,
            nextPct,
            canary.featureName
          );
          if (nextPct === 100) {
            await setFeatureEnabledByName(state.connection, canary.featureName, true);
            targetFlag.enabled = true;
            canary.status = 'completed';
          }

          if (state.aws.enabled) {
            await syncFlagsToDynamoEdge(state.aws, state.connection.environmentApiKey, liveFlags).catch(() => null);
            await publishEventBridgeAudit(state.aws, 'CanaryStepped', {
              featureName: canary.featureName,
              percentage: nextPct,
              status: canary.status,
            });
          }

          pushEvent({
            timestamp: canary.lastSteppedAt,
            type: 'CANARY_STEP',
            featureName: canary.featureName,
            message: `Canary rollout for ${canary.featureName} stepped to ${nextPct}%`,
            actor: 'flagguard-canary',
          });
        } else {
          canary.status = 'completed';
        }
      }
    }

    state.lastTickAt = new Date().toISOString();
    state.lastError = null;
    saveState();
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    state.lastTickAt = new Date().toISOString();
  } finally {
    globalForEngine.__flagguardTickBusy = false;
  }
}

async function runSimulatorBurst(): Promise<void> {
  const state = getState();
  if (!state.simulatorRunning) return;

  if (state.aws.enabled && state.aws.lambdaUrl) {
    try {
      const results = await Promise.all(
        Array.from({ length: 2 }, () =>
          fetch(state.aws.lambdaUrl, { cache: 'no-store' })
            .then((r) => r.json())
            .catch(() => null)
        )
      );
      const sample = results.find((r) => r && typeof r.edgeCacheReadMs === 'number');
      if (sample) {
        state.aws.lastLambdaReadMs = sample.edgeCacheReadMs;
        state.aws.lastLambdaSource = sample.flagSource;
      }
    } catch {
      // ignore transient invoke error
    }
    return;
  }

  const demoUrl = (process.env.DEMO_APP_URL || 'http://localhost:4000').replace(/\/$/, '');
  await Promise.all(
    Array.from({ length: 3 }, (_, idx) =>
      fetch(`${demoUrl}/checkout?userId=sim_user_${(Date.now() + idx) % 100}`, { cache: 'no-store' }).catch(() => null)
    )
  );
}

export function ensureBackgroundEngineStarted(): void {
  if (globalForEngine.__flagguardIntervalsStarted) return;
  globalForEngine.__flagguardIntervalsStarted = true;

  setTimeout(() => {
    void runEngineTick();
  }, 500);

  setInterval(() => {
    const state = getState();
    if (state.engineRunning) {
      void runEngineTick();
    }
  }, 2500);

  setInterval(() => {
    void runSimulatorBurst();
  }, 2000);
}
