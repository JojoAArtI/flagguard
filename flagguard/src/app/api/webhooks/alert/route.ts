import { NextResponse } from 'next/server';
import { isSafeFeatureName, parseInboundAlert } from '@/lib/alert-parser';
import { publishEventBridgeAudit, syncFlagsToDynamoEdge } from '@/lib/aws-control-plane';
import { setFeatureEnabledByName, updateCanarySegmentPercentage } from '@/lib/flagsmith-admin';
import { sendIncidentAlerts } from '@/lib/notifier';
import {
  checkRateLimit,
  getAlertSecret,
  getClientIp,
  isAuthenticatedRequest,
  safeEqual,
} from '@/lib/security';
import { getState, saveState } from '@/lib/store';
import type { IncidentRecord } from '@/lib/types';

export const dynamic = 'force-dynamic';

async function isAuthorizedAlertWebhook(req: Request, querySecret: string | null): Promise<boolean> {
  if (await isAuthenticatedRequest(req)) return true;

  const expected = getAlertSecret();
  if (!expected) return true;

  const headerSecret = req.headers.get('x-flagguard-secret') || '';
  if (headerSecret && safeEqual(headerSecret, expected)) return true;

  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ') && safeEqual(authHeader.slice(7).trim(), expected)) return true;

  if (querySecret && safeEqual(querySecret, expected)) return true;

  return false;
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!checkRateLimit('alert_webhook', ip, 30, 60_000)) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const queryFlag = searchParams.get('flag');
    const querySecret = searchParams.get('secret');

    if (!(await isAuthorizedAlertWebhook(req, querySecret))) {
      return NextResponse.json({ error: 'Invalid or missing alert webhook secret' }, { status: 401 });
    }

    const body = (await req.json()) as Record<string, unknown>;

    // Only confirm official AWS SNS HTTPS endpoints (prevents SSRF)
    if (body.Type === 'SubscriptionConfirmation' && typeof body.SubscribeURL === 'string') {
      if (!/^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\//i.test(body.SubscribeURL)) {
        return NextResponse.json({ error: 'Untrusted SNS SubscribeURL' }, { status: 400 });
      }
      await fetch(body.SubscribeURL).catch(() => null);
      return NextResponse.json({ ok: true, snsConfirmed: true });
    }

    const parsed = parseInboundAlert(body, queryFlag);
    const state = getState();

    if (!parsed.firing) {
      return NextResponse.json({ ok: true, ignored: true, reason: 'Alert status is not firing' });
    }

    if (parsed.featureName && !isSafeFeatureName(parsed.featureName)) {
      return NextResponse.json({ error: 'Invalid flag name format' }, { status: 400 });
    }

    const targetFeatureName =
      parsed.featureName ||
      state.guardRules.find((r) => r.enabled && state.flags.some((f) => f.name === r.featureName && f.enabled))
        ?.featureName ||
      state.guardRules[0]?.featureName;

    if (!targetFeatureName) {
      return NextResponse.json(
        { error: 'No target flag specified (?flag=<name>, labels.flag, or featureName)' },
        { status: 400 }
      );
    }

    const updated = await setFeatureEnabledByName(state.connection, targetFeatureName, false);
    const liveFlag = state.flags.find((f) => f.name === targetFeatureName);
    if (liveFlag) liveFlag.enabled = false;

    if (state.aws.enabled) {
      await syncFlagsToDynamoEdge(state.aws, state.connection.environmentApiKey, state.flags).catch(() => null);
      await publishEventBridgeAudit(state.aws, 'FlagRolledBackViaAlert', {
        featureName: targetFeatureName,
        source: parsed.source,
        reason: parsed.reason,
      });
    }

    for (const canary of state.canaryRollouts) {
      if (canary.featureName === targetFeatureName && canary.status === 'running') {
        canary.status = 'rolled_back';
        canary.currentPercentage = 0;
        await updateCanarySegmentPercentage(state.connection, updated.featureId, 0, targetFeatureName);
      }
    }

    const latestSample = state.telemetryHistory[state.telemetryHistory.length - 1];
    const incident: IncidentRecord = {
      id: `inc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      featureName: targetFeatureName,
      reason: `[${parsed.source}] ${parsed.reason}`,
      errorRatePct: latestSample?.errorRatePct ?? 0,
      p95LatencyMs: latestSample?.p95LatencyMs ?? 0,
      actionTaken: `Auto-disabled "${targetFeatureName}" via inbound ${parsed.source} alert`,
      resolved: true,
      notifiedChannels: [],
      attributionMode: 'external_alert',
      attributionEvidence: `Push alert received from ${parsed.source} targeting "${targetFeatureName}"`,
    };

    incident.notifiedChannels = await sendIncidentAlerts(state.alerts, incident);
    state.incidents.unshift(incident);
    if (state.incidents.length > 40) state.incidents.length = 40;

    state.events.unshift({
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: incident.timestamp,
      type: 'AUTO_ROLLBACK',
      featureName: targetFeatureName,
      message: `ALERT WEBHOOK (${parsed.source}): Auto-disabled ${targetFeatureName} — ${parsed.reason}`,
      actor: parsed.source,
    });
    if (state.events.length > 80) state.events.length = 80;

    saveState();
    return NextResponse.json({ ok: true, source: parsed.source, featureName: targetFeatureName, incident });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to process inbound alert webhook' },
      { status: 500 }
    );
  }
}
