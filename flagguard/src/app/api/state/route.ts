import { NextResponse } from 'next/server';
import { ensureBackgroundEngineStarted, runEngineTick } from '@/lib/engine';
import { isAuthConfigured, isAuthenticatedRequest } from '@/lib/security';
import { getState, saveState } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  ensureBackgroundEngineStarted();
  const state = getState();
  const authenticated = await isAuthenticatedRequest(req);
  const authRequired = isAuthConfigured();

  return NextResponse.json({
    ...state,
    auth: {
      required: authRequired,
      authenticated,
    },
    connection: {
      ...state.connection,
      adminAuthHeader: state.connection.adminAuthHeader ? '•••••••• (configured)' : '',
      environmentApiKey: authenticated ? state.connection.environmentApiKey : state.connection.environmentApiKey ? '••••••••' : '',
      demoAdminEmail: authenticated ? state.connection.demoAdminEmail : undefined,
      demoAdminPassword: authenticated ? state.connection.demoAdminPassword : undefined,
    },
    alerts: {
      slackWebhookUrl: authenticated ? state.alerts.slackWebhookUrl : state.alerts.slackWebhookUrl ? '•••••••• (configured)' : '',
      discordWebhookUrl: authenticated ? state.alerts.discordWebhookUrl : state.alerts.discordWebhookUrl ? '•••••••• (configured)' : '',
      customWebhookUrl: authenticated ? state.alerts.customWebhookUrl : state.alerts.customWebhookUrl ? '•••••••• (configured)' : '',
    },
  });
}

export async function POST(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  ensureBackgroundEngineStarted();
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  const state = getState();

  switch (body.action) {
    case 'toggle_simulator':
      state.simulatorRunning = !state.simulatorRunning;
      saveState();
      break;
    case 'toggle_engine':
      state.engineRunning = !state.engineRunning;
      saveState();
      break;
    case 'trigger_tick':
      await runEngineTick();
      break;
    case 'clear_incidents':
      state.incidents = [];
      state.events = [];
      saveState();
      break;
    default:
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }

  return NextResponse.json({ ok: true, simulatorRunning: state.simulatorRunning, engineRunning: state.engineRunning });
}
