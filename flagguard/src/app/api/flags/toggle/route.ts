import { NextResponse } from 'next/server';
import { publishEventBridgeAudit, syncFlagsToDynamoEdge } from '@/lib/aws-control-plane';
import { ensureBackgroundEngineStarted, runEngineTick } from '@/lib/engine';
import { setFeatureEnabledByName } from '@/lib/flagsmith-admin';
import { isAuthenticatedRequest } from '@/lib/security';
import { getState, saveState } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  ensureBackgroundEngineStarted();
  try {
    const { featureName, enabled } = (await req.json()) as {
      featureName: string;
      enabled: boolean;
    };
    if (!featureName || !/^[a-zA-Z0-9_-]{1,100}$/.test(featureName) || typeof enabled !== 'boolean') {
      return NextResponse.json({ error: 'Valid featureName and boolean enabled are required' }, { status: 400 });
    }

    const state = getState();
    const updated = await setFeatureEnabledByName(state.connection, featureName, enabled);

    const existing = state.flags.find((f) => f.name === featureName);
    if (existing) existing.enabled = enabled;

    if (state.aws.enabled) {
      await syncFlagsToDynamoEdge(state.aws, state.connection.environmentApiKey, state.flags).catch(() => null);
      await publishEventBridgeAudit(state.aws, enabled ? 'FlagEnabled' : 'FlagDisabled', {
        featureName,
        enabled,
        environment: state.connection.environmentName,
      });
    }

    state.events.unshift({
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      type: enabled ? 'FLAG_ENABLED' : 'FLAG_DISABLED',
      featureName,
      message: `${enabled ? 'Enabled' : 'Disabled'} ${featureName} in Flagsmith (${state.connection.environmentName})`,
      actor: 'flagguard-ui',
    });
    if (state.events.length > 80) state.events.length = 80;
    saveState();

    void runEngineTick();

    return NextResponse.json({ ok: true, flag: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to toggle flag' },
      { status: 500 }
    );
  }
}
