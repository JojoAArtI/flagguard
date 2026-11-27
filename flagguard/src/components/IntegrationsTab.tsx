'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import type { AlertConfig, FlagsmithConnectionConfig, MetricSourceConfig, MetricSourceType } from '@/lib/types';

interface Props {
  connection: FlagsmithConnectionConfig;
  metricSource: MetricSourceConfig;
  alerts: AlertConfig;
  onSaved: () => Promise<void>;
  onTestAlertWebhook: () => Promise<void>;
  onRequireAuth?: () => void;
}

export function IntegrationsTab({
  connection,
  metricSource,
  alerts,
  onSaved,
  onTestAlertWebhook,
  onRequireAuth,
}: Props) {
  const [flagsmithUrl, setFlagsmithUrl] = useState(connection.flagsmithUrl);
  const [flagsmithPublicUrl, setFlagsmithPublicUrl] = useState(connection.flagsmithPublicUrl);
  const [adminToken, setAdminToken] = useState('');
  const [environmentApiKey, setEnvironmentApiKey] = useState(connection.environmentApiKey);
  const [metricSourceType, setMetricSourceType] = useState<MetricSourceType>(metricSource.type);
  const [endpointUrl, setEndpointUrl] = useState(metricSource.endpointUrl);
  const [awsRegion, setAwsRegion] = useState(metricSource.awsRegion || 'ap-south-1');
  const [cloudWatchNamespace, setCloudWatchNamespace] = useState(
    metricSource.cloudWatchNamespace || 'FlagGuard/Workloads'
  );
  const [promErrorMetric, setPromErrorMetric] = useState(
    metricSource.promErrorMetric || 'flagshop_error_rate_pct'
  );
  const [promLatencyMetric, setPromLatencyMetric] = useState(
    metricSource.promLatencyMetric || 'flagshop_latency_p95_ms'
  );
  const [promRequestsMetric, setPromRequestsMetric] = useState(
    metricSource.promRequestsMetric || 'flagshop_requests_total'
  );
  const [promErrorsCountMetric, setPromErrorsCountMetric] = useState(
    metricSource.promErrorsCountMetric || 'flagshop_errors_5xx_total'
  );
  const [slackWebhookUrl, setSlackWebhookUrl] = useState(alerts.slackWebhookUrl);
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState(alerts.discordWebhookUrl);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [origin, setOrigin] = useState('http://localhost:3000');

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      setOrigin(window.location.origin);
    }
  }, []);

  const inputCls =
    'w-full rounded-[10px] border border-[#d6d6d6] bg-white px-3.5 py-2.5 text-[14px] text-[#1d1d1f] placeholder:text-[#707070] focus:border-[#0071e3] focus:outline-none';

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          flagsmithUrl,
          flagsmithPublicUrl,
          adminToken: adminToken.trim() || undefined,
          environmentApiKey,
          metricSourceType,
          endpointUrl,
          awsRegion,
          cloudWatchNamespace,
          promErrorMetric,
          promLatencyMetric,
          promRequestsMetric,
          promErrorsCountMetric,
          slackWebhookUrl,
          discordWebhookUrl,
        }),
      });
      if (res.status === 401) {
        onRequireAuth?.();
        setResult({ ok: false, msg: 'Admin sign-in is required to update integrations.' });
        return;
      }
      const data = await res.json();
      if (data.testResult?.ok) {
        setResult({ ok: true, msg: `Connected. Synced ${data.testResult.flagCount} flags from Flagsmith.` });
        await onSaved();
      } else {
        setResult({ ok: false, msg: data.testResult?.error || 'Saved, but connection check failed.' });
      }
    } catch (err) {
      setResult({ ok: false, msg: err instanceof Error ? err.message : 'Request failed' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-[32px] font-semibold leading-[1.15] tracking-[0.004em] text-[#1d1d1f]">
          Integrations &amp; Connections
        </h2>
        <p className="mt-1.5 text-[17px] text-[#707070]">
          Connect FlagGuard to any self-hosted or cloud Flagsmith instance, configure telemetry sources, and wire inbound or outbound webhooks.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Flagsmith Connection */}
          <div className="rounded-[28px] bg-[#f5f5f7] p-7 space-y-4">
            <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">1. Flagsmith Instance</h3>
            <p className="text-[14px] text-[#707070]">
              Pre-seeded with your local Docker Flagsmith instance, or point to any external Flagsmith server.
            </p>
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Flagsmith API URL</span>
              <input value={flagsmithUrl} onChange={(e) => setFlagsmithUrl(e.target.value)} className={inputCls} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Flagsmith UI Public URL</span>
              <input
                value={flagsmithPublicUrl}
                onChange={(e) => setFlagsmithPublicUrl(e.target.value)}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Environment API Key</span>
              <input
                value={environmentApiKey}
                onChange={(e) => setEnvironmentApiKey(e.target.value)}
                className={`${inputCls} font-mono text-[13px]`}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">
                Master API Key (leave blank to keep current)
              </span>
              <input
                type="password"
                placeholder="••••••••"
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                className={`${inputCls} font-mono text-[13px]`}
              />
            </label>
          </div>

          {/* Telemetry & Alerts */}
          <div className="space-y-6">
            <div className="rounded-[28px] bg-[#f5f5f7] p-7 space-y-4">
              <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">2. Telemetry Source</h3>
              <label className="block">
                <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Adapter Type</span>
                <select
                  value={metricSourceType}
                  onChange={(e) => setMetricSourceType(e.target.value as MetricSourceType)}
                  className={inputCls}
                >
                  <option value="http_json">HTTP JSON (/metrics?format=json)</option>
                  <option value="prometheus">Prometheus (/metrics)</option>
                  <option value="cloudwatch">AWS CloudWatch (Optional)</option>
                </select>
              </label>

              {metricSourceType === 'cloudwatch' ? (
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">AWS Region</span>
                    <input value={awsRegion} onChange={(e) => setAwsRegion(e.target.value)} className={inputCls} />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Namespace</span>
                    <input
                      value={cloudWatchNamespace}
                      onChange={(e) => setCloudWatchNamespace(e.target.value)}
                      className={inputCls}
                    />
                  </label>
                </div>
              ) : (
                <div className="space-y-3">
                  <label className="block">
                    <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Metrics Endpoint URL</span>
                    <input value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} className={inputCls} />
                  </label>
                  {metricSourceType === 'prometheus' && (
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-[#474747]">Error Rate Gauge</span>
                        <input
                          value={promErrorMetric}
                          onChange={(e) => setPromErrorMetric(e.target.value)}
                          className={`${inputCls} font-mono text-[12px]`}
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-[#474747]">P95 Latency Gauge</span>
                        <input
                          value={promLatencyMetric}
                          onChange={(e) => setPromLatencyMetric(e.target.value)}
                          className={`${inputCls} font-mono text-[12px]`}
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-[#474747]">Total Requests Gauge</span>
                        <input
                          value={promRequestsMetric}
                          onChange={(e) => setPromRequestsMetric(e.target.value)}
                          className={`${inputCls} font-mono text-[12px]`}
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-[#474747]">5xx Errors Gauge</span>
                        <input
                          value={promErrorsCountMetric}
                          onChange={(e) => setPromErrorsCountMetric(e.target.value)}
                          className={`${inputCls} font-mono text-[12px]`}
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-[28px] bg-[#f5f5f7] p-7 space-y-4">
              <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">3. Outbound Alerts</h3>
              <label className="block">
                <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Slack Incoming Webhook</span>
                <input
                  value={slackWebhookUrl}
                  onChange={(e) => setSlackWebhookUrl(e.target.value)}
                  placeholder="https://hooks.slack.com/services/..."
                  className={inputCls}
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Discord Webhook</span>
                <input
                  value={discordWebhookUrl}
                  onChange={(e) => setDiscordWebhookUrl(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className={inputCls}
                />
              </label>
            </div>
          </div>
        </div>

        {result && (
          <div
            className={`flex items-center gap-2 rounded-[20px] px-5 py-3.5 text-[14px] ${
              result.ok ? 'bg-[#f5f5f7] text-[#1d1d1f]' : 'bg-[#b64400]/10 text-[#b64400]'
            }`}
          >
            {result.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0071e3]" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-[#b64400]" />
            )}
            <span>{result.msg}</span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-[980px] bg-[#0071e3] px-6 py-2.5 text-[15px] text-white transition hover:bg-[#0077ed] disabled:opacity-50"
          >
            {saving ? 'Testing & Saving...' : 'Save & Test Connection'}
          </button>
        </div>
      </form>

      {/* Inbound Alert Webhook Bridge */}
      <div className="rounded-[28px] bg-[#f5f5f7] p-7 sm:p-9">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="font-display text-[24px] font-semibold text-[#1d1d1f]">
              4. Inbound Alert Webhook Bridge
            </h3>
            <p className="mt-1.5 max-w-2xl text-[15px] leading-[1.47] text-[#707070]">
              Already running Prometheus Alertmanager, Grafana, or AWS CloudWatch SNS? Point alerts to{' '}
              <code className="text-[#1d1d1f]">POST /api/webhooks/alert</code> to trigger immediate Flagsmith rollbacks.
            </p>
          </div>
          <button
            type="button"
            onClick={onTestAlertWebhook}
            className="shrink-0 rounded-[980px] border border-[#1d1d1f]/80 px-5 py-2.5 text-[14px] text-[#1d1d1f] transition hover:bg-white"
          >
            Send Test Alert Webhook
          </button>
        </div>
        <pre className="mt-5 overflow-x-auto rounded-[20px] bg-white p-4 font-mono text-[12px] text-[#474747]">{`curl -X POST ${origin}/api/webhooks/alert \\
  -H "Content-Type: application/json" \\
  -d '{"alerts":[{"status":"firing","labels":{"alertname":"High5xx","flag":"new_checkout_v2"}}]}'`}</pre>
      </div>
    </div>
  );
}
