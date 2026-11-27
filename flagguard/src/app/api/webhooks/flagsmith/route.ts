import { NextResponse } from 'next/server';
import { syncFlagsToDynamoEdge } from '@/lib/aws-control-plane';
import { runEngineTick } from '@/lib/engine';
import { fetchEnvironmentFlags } from '@/lib/flagsmith-admin';
import { verifyFlagsmithSignature } from '@/lib/security';
import { getState, saveState } from '@/lib/store';

export const dynamic = 'force-dynamic';

interface WebhookStateBlock {
  enabled?: boolean;
  feature?: { name?: string };
  environment?: { name?: string };
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-flagsmith-signature');
    if (!verifyFlagsmithSignature(rawBody, signature)) {
      return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
    }

    const payload = JSON.parse(rawBody) as {
      event_type?: string;
      data?: WebhookStateBlock & {
        new_state?: WebhookStateBlock;
        previous_state?: WebhookStateBlock;
      };
    };

    const stateBlock = payload?.data?.new_state || payload?.data?.previous_state || payload?.data;
    const featureName = stateBlock?.feature?.name || 'unknown_flag';
    const enabled = stateBlock?.enabled;
    const envName = stateBlock?.environment?.name || 'Production';

    const state = getState();
    state.events.unshift({
      id: `wh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      type: 'WEBHOOK_RECEIVED',
      featureName,
      message: `Webhook ${payload.event_type || 'FLAG_UPDATED'}: ${featureName} -> ${enabled ? 'ON' : 'OFF'} (${envName})`,
      actor: 'flagsmith-webhook',
    });
    if (state.events.length > 80) state.events.length = 80;

    if (state.aws.enabled) {
      const liveFlags = await fetchEnvironmentFlags(state.connection).catch(() => state.flags);
      state.flags = liveFlags;
      await syncFlagsToDynamoEdge(state.aws, state.connection.environmentApiKey, liveFlags).catch(() => null);
    }

    saveState();

    void runEngineTick();

    return NextResponse.json({ received: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid webhook payload' },
      { status: 400 }
    );
  }
}
