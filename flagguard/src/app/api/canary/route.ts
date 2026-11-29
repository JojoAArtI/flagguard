import { NextResponse } from 'next/server';
import {
  fetchEnvironmentFlags,
  setFeatureEnabledByName,
  updateCanarySegmentPercentage,
} from '@/lib/flagsmith-admin';
import { isAuthenticatedRequest } from '@/lib/security';
import { getState, saveState } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      action: 'start' | 'stop' | 'reset';
      featureName: string;
      steps?: number[];
      stepIntervalSeconds?: number;
    };

    if (!body.featureName || !/^[a-zA-Z0-9_-]{1,100}$/.test(body.featureName)) {
      return NextResponse.json({ error: 'Valid featureName is required' }, { status: 400 });
    }

    const state = getState();
    let flag = state.flags.find((f) => f.name === body.featureName);
    if (!flag && state.connection.environmentApiKey) {
      const liveFlags = await fetchEnvironmentFlags(state.connection);
      state.flags = liveFlags;
      flag = liveFlags.find((f) => f.name === body.featureName);
    }
    if (body.action === 'start' && !flag) {
      return NextResponse.json(
        { error: `Flag "${body.featureName}" not found in Flagsmith environment ${state.connection.environmentName}.` },
        { status: 404 }
      );
    }
    let canary = state.canaryRollouts.find((c) => c.featureName === body.featureName);

    const validatedSteps =
      Array.isArray(body.steps) && body.steps.length > 0
        ? body.steps.slice(0, 10).map((n) => Math.min(100, Math.max(1, Math.round(Number(n)))))
        : [10, 25, 50, 100];
    const validatedInterval = Math.min(86400, Math.max(2, Math.round(Number(body.stepIntervalSeconds ?? 10))));

    if (!canary) {
      canary = {
        id: `canary-${Date.now()}`,
        featureName: body.featureName,
        steps: validatedSteps,
        currentStepIndex: 0,
        currentPercentage: 0,
        stepIntervalSeconds: validatedInterval,
        status: 'idle',
        lastSteppedAt: null,
        startedAt: null,
      };
      state.canaryRollouts.push(canary);
    }

    if (body.action === 'start') {
      canary.steps = body.steps && body.steps.length > 0 ? validatedSteps : canary.steps;
      canary.stepIntervalSeconds = body.stepIntervalSeconds ? validatedInterval : canary.stepIntervalSeconds;
      canary.currentStepIndex = 0;
      canary.currentPercentage = canary.steps[0];
      canary.status = 'running';
      canary.startedAt = new Date().toISOString();
      canary.lastSteppedAt = canary.startedAt;

      if (flag) {
        await setFeatureEnabledByName(state.connection, body.featureName, false);
        await updateCanarySegmentPercentage(
          state.connection,
          flag.featureId,
          canary.currentPercentage,
          body.featureName
        );
      }

      state.events.unshift({
        id: `evt_${Date.now()}`,
        timestamp: canary.startedAt,
        type: 'CANARY_STEP',
        featureName: body.featureName,
        message: `Started progressive canary for ${body.featureName} at ${canary.currentPercentage}%`,
        actor: 'flagguard-canary',
      });
    } else if (body.action === 'stop' || body.action === 'reset') {
      canary.status = 'idle';
      canary.currentStepIndex = 0;
      canary.currentPercentage = 0;
      if (flag) {
        await updateCanarySegmentPercentage(state.connection, flag.featureId, 0, body.featureName);
      }
    }

    saveState();
    return NextResponse.json({ ok: true, canary });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Canary action failed' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }
  const state = getState();
  state.canaryRollouts = state.canaryRollouts.filter((c) => c.id !== id);
  saveState();
  return NextResponse.json({ ok: true });
}
