import { NextResponse } from 'next/server';
import { testFlagsmithConnection } from '@/lib/flagsmith-admin';
import { assertSafeOutboundUrl, isAuthenticatedRequest } from '@/lib/security';
import { getState, saveState } from '@/lib/store';
import type { MetricSourceType } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      flagsmithUrl?: string;
      flagsmithPublicUrl?: string;
      adminToken?: string;
      environmentApiKey?: string;
      projectId?: number | null;
      environmentId?: number | null;
      metricSourceType?: MetricSourceType;
      endpointUrl?: string;
      awsRegion?: string;
      cloudWatchNamespace?: string;
      cloudWatchErrorMetric?: string;
      cloudWatchLatencyMetric?: string;
      promErrorMetric?: string;
      promLatencyMetric?: string;
      promRequestsMetric?: string;
      promErrorsCountMetric?: string;
      slackWebhookUrl?: string;
      discordWebhookUrl?: string;
      customWebhookUrl?: string;
    };

    // SSRF validation on all user-supplied URLs before saving or fetching
    if (body.flagsmithUrl) await assertSafeOutboundUrl(body.flagsmithUrl, true);
    if (body.flagsmithPublicUrl) await assertSafeOutboundUrl(body.flagsmithPublicUrl, true);
    if (body.endpointUrl) await assertSafeOutboundUrl(body.endpointUrl, true);
    if (body.slackWebhookUrl) await assertSafeOutboundUrl(body.slackWebhookUrl, false);
    if (body.discordWebhookUrl) await assertSafeOutboundUrl(body.discordWebhookUrl, false);
    if (body.customWebhookUrl) await assertSafeOutboundUrl(body.customWebhookUrl, false);

    const state = getState();

    if (body.flagsmithUrl) state.connection.flagsmithUrl = body.flagsmithUrl.replace(/\/$/, '');
    if (body.flagsmithPublicUrl) state.connection.flagsmithPublicUrl = body.flagsmithPublicUrl.replace(/\/$/, '');
    if (body.adminToken) {
      state.connection.adminAuthHeader =
        body.adminToken.startsWith('Api-Key ') || body.adminToken.startsWith('Token ')
          ? body.adminToken
          : `Api-Key ${body.adminToken}`;
    }
    if (body.environmentApiKey && !body.environmentApiKey.includes('••')) {
      const changedEnvKey = body.environmentApiKey !== state.connection.environmentApiKey;
      state.connection.environmentApiKey = body.environmentApiKey;
      if (changedEnvKey) {
        state.connection.projectId = body.projectId ?? null;
        state.connection.environmentId = body.environmentId ?? null;
        state.connection.canarySegmentId = null;
      }
    }
    if (body.projectId !== undefined) state.connection.projectId = body.projectId;
    if (body.environmentId !== undefined) state.connection.environmentId = body.environmentId;

    if (body.metricSourceType) state.metricSource.type = body.metricSourceType;
    if (body.endpointUrl) state.metricSource.endpointUrl = body.endpointUrl;
    if (body.awsRegion) state.metricSource.awsRegion = body.awsRegion;
    if (body.cloudWatchNamespace) state.metricSource.cloudWatchNamespace = body.cloudWatchNamespace;
    if (body.cloudWatchErrorMetric) state.metricSource.cloudWatchErrorMetric = body.cloudWatchErrorMetric;
    if (body.cloudWatchLatencyMetric) state.metricSource.cloudWatchLatencyMetric = body.cloudWatchLatencyMetric;
    if (body.promErrorMetric !== undefined) state.metricSource.promErrorMetric = body.promErrorMetric.trim();
    if (body.promLatencyMetric !== undefined) state.metricSource.promLatencyMetric = body.promLatencyMetric.trim();
    if (body.promRequestsMetric !== undefined) state.metricSource.promRequestsMetric = body.promRequestsMetric.trim();
    if (body.promErrorsCountMetric !== undefined) {
      state.metricSource.promErrorsCountMetric = body.promErrorsCountMetric.trim();
    }

    if (body.slackWebhookUrl !== undefined && !body.slackWebhookUrl.includes('••')) {
      state.alerts.slackWebhookUrl = body.slackWebhookUrl;
    }
    if (body.discordWebhookUrl !== undefined && !body.discordWebhookUrl.includes('••')) {
      state.alerts.discordWebhookUrl = body.discordWebhookUrl;
    }
    if (body.customWebhookUrl !== undefined && !body.customWebhookUrl.includes('••')) {
      state.alerts.customWebhookUrl = body.customWebhookUrl;
    }

    const testResult = await testFlagsmithConnection(state.connection);
    saveState();

    return NextResponse.json({ ok: testResult.ok, testResult });
  } catch (err) {
    return NextResponse.json(
      { ok: false, testResult: { ok: false, error: err instanceof Error ? err.message : 'Invalid settings' } },
      { status: 400 }
    );
  }
}
