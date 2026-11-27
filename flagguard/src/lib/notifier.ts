import { assertSafeOutboundUrl } from './security';
import type { AlertConfig, IncidentRecord } from './types';

export async function sendIncidentAlerts(alerts: AlertConfig, incident: IncidentRecord): Promise<string[]> {
  const notified: string[] = [];
  const summary = `🚨 FlagGuard Auto-Rollback Triggered\n• Flag: \`${incident.featureName}\`\n• Reason: ${incident.reason}\n• Error Rate: ${incident.errorRatePct}% | P95 Latency: ${incident.p95LatencyMs}ms\n• Action: ${incident.actionTaken}`;

  if (alerts.slackWebhookUrl) {
    try {
      await assertSafeOutboundUrl(alerts.slackWebhookUrl, false);
      const res = await fetch(alerts.slackWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: summary }),
      });
      if (res.ok) notified.push('slack');
    } catch {
      // non-fatal
    }
  }

  if (alerts.discordWebhookUrl) {
    try {
      await assertSafeOutboundUrl(alerts.discordWebhookUrl, false);
      const res = await fetch(alerts.discordWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: summary }),
      });
      if (res.ok) notified.push('discord');
    } catch {
      // non-fatal
    }
  }

  if (alerts.customWebhookUrl) {
    try {
      await assertSafeOutboundUrl(alerts.customWebhookUrl, false);
      const res = await fetch(alerts.customWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'FLAGGUARD_AUTO_ROLLBACK', incident }),
      });
      if (res.ok) notified.push('webhook');
    } catch {
      // non-fatal
    }
  }

  return notified;
}
