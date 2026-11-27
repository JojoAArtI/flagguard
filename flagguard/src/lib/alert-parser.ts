export interface ParsedAlert {
  source: 'alertmanager' | 'grafana' | 'cloudwatch_sns' | 'generic';
  firing: boolean;
  featureName: string | null;
  reason: string;
}

export function isSafeFeatureName(name: string | null): name is string {
  return Boolean(name && /^[a-zA-Z0-9_-]{1,100}$/.test(name));
}

export function parseInboundAlert(raw: Record<string, unknown>, queryFlag: string | null): ParsedAlert {
  if (raw.Type === 'Notification' && typeof raw.Message === 'string') {
    try {
      const inner = JSON.parse(raw.Message) as Record<string, unknown>;
      const stateVal = String(inner.NewStateValue || '').toUpperCase();
      const alarmName = String(inner.AlarmName || 'CloudWatch Alarm');
      const reason = String(inner.NewStateReason || alarmName);
      const match = alarmName.match(/flag[:_-]([a-zA-Z0-9_-]+)/i) || alarmName.match(/^flagguard-([a-zA-Z0-9_-]+?)-/i);
      return {
        source: 'cloudwatch_sns',
        firing: stateVal === 'ALARM' || stateVal === 'FIRING',
        featureName: queryFlag || (match ? match[1] : null),
        reason: `CloudWatch Alarm (${alarmName}): ${reason}`,
      };
    } catch {
      return {
        source: 'cloudwatch_sns',
        firing: true,
        featureName: queryFlag,
        reason: String(raw.Message).slice(0, 300),
      };
    }
  }

  if (Array.isArray(raw.alerts)) {
    const firingAlerts = raw.alerts.filter(
      (a): a is Record<string, unknown> =>
        Boolean(a && typeof a === 'object' && String((a as Record<string, unknown>).status || 'firing').toLowerCase() === 'firing')
    );
    const first = firingAlerts[0] || (raw.alerts[0] as Record<string, unknown> | undefined);
    const labels = (first?.labels as Record<string, unknown> | undefined) || {};
    const commonLabels = (raw.commonLabels as Record<string, unknown> | undefined) || {};
    const annotations = (first?.annotations as Record<string, unknown> | undefined) || {};
    const commonAnnotations = (raw.commonAnnotations as Record<string, unknown> | undefined) || {};

    const featureName =
      queryFlag ||
      (typeof labels.flag === 'string' && labels.flag) ||
      (typeof labels.feature === 'string' && labels.feature) ||
      (typeof commonLabels.flag === 'string' && commonLabels.flag) ||
      (typeof commonLabels.feature === 'string' && commonLabels.feature) ||
      null;

    const alertTitle = String(labels.alertname || commonLabels.alertname || raw.title || 'External Alert');
    const summary = String(annotations.summary || annotations.description || commonAnnotations.summary || raw.message || '');

    return {
      source: raw.orgId !== undefined || raw.ruleUid !== undefined ? 'grafana' : 'alertmanager',
      firing: firingAlerts.length > 0 || String(raw.status || '').toLowerCase() === 'firing',
      featureName,
      reason: (summary ? `${alertTitle}: ${summary}` : alertTitle).slice(0, 400),
    };
  }

  const statusStr = String(raw.status || 'firing').toLowerCase();
  const featureName =
    queryFlag ||
    (typeof raw.featureName === 'string' && raw.featureName) ||
    (typeof raw.flag === 'string' && raw.flag) ||
    null;

  return {
    source: 'generic',
    firing: statusStr === 'firing' || statusStr === 'alarm' || statusStr === 'critical',
    featureName,
    reason: String(raw.reason || raw.message || 'External monitoring alert triggered').slice(0, 400),
  };
}
