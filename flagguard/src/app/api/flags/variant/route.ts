import { NextResponse } from 'next/server';
import { publishEventBridgeAudit, syncFlagsToDynamoEdge } from '@/lib/aws-control-plane';
import { ensureBackgroundEngineStarted, runEngineTick } from '@/lib/engine';
import { setMultivariateVariantAllocation } from '@/lib/flagsmith-admin';
import { isAuthenticatedRequest } from '@/lib/security';
import { getState, saveState } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  ensureBackgroundEngineStarted();

  try {
    const body = (await req.json()) as {
      featureName?: string;
      variant?: string;
      percentageAllocation?: number;
    };

    if (
      !body.featureName ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(body.featureName) ||
      !body.variant ||
      typeof body.percentageAllocation !== 'number'
    ) {
      return NextResponse.json(
        { error: 'featureName, variant, and numeric percentageAllocation are required' },
        { status: 400 }
      );
    }

    const state = getState();
    const updated = await setMultivariateVariantAllocation(
      state.connection,
      body.featureName,
      body.variant,
      body.percentageAllocation
    );

    const idx = state.flags.findIndex((f) => f.name === body.featureName);
    if (idx >= 0) state.flags[idx] = updated;

    if (state.aws.enabled) {
      await syncFlagsToDynamoEdge(state.aws, state.connection.environmentApiKey, state.flags).catch(() => null);
      await publishEventBridgeAudit(state.aws, 'VariantAllocationUpdated', {
        featureName: body.featureName,
        variant: body.variant,
        percentageAllocation: body.percentageAllocation,
      });
    }

    state.events.unshift({
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      type: body.percentageAllocation > 0 ? 'FLAG_ENABLED' : 'FLAG_DISABLED',
      featureName: body.featureName,
      message: `Set multivariate variant "${body.variant}" on ${body.featureName} to ${body.percentageAllocation}%`,
      actor: 'flagguard-ui',
    });
    if (state.events.length > 80) state.events.length = 80;
    saveState();

    void runEngineTick();

    return NextResponse.json({ ok: true, flag: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update multivariate variant' },
      { status: 500 }
    );
  }
}
