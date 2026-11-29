'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Shield } from 'lucide-react';
import { AwsTab } from '@/components/AwsTab';
import { CanariesTab } from '@/components/CanariesTab';
import { DemoDrawer } from '@/components/DemoDrawer';
import { DocsTab } from '@/components/DocsTab';
import { GuardrailsTab } from '@/components/GuardrailsTab';
import { IncidentsTab } from '@/components/IncidentsTab';
import { IntegrationsTab } from '@/components/IntegrationsTab';
import { TelemetryChart } from '@/components/TelemetryChart';
import type { FlagGuardState, GuardRule } from '@/lib/types';

type TabId = 'overview' | 'aws' | 'guardrails' | 'canaries' | 'incidents' | 'integrations' | 'docs';

export default function HomePage() {
  const [state, setState] = useState<FlagGuardState | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [busyFlag, setBusyFlag] = useState<string | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as FlagGuardState;
        setState(data);
      }
    } catch {
      // ignore transient poll error
    }
  }, []);

  useEffect(() => {
    void loadState();
    const timer = setInterval(() => {
      void loadState();
    }, 2000);
    return () => clearInterval(timer);
  }, [loadState]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  }

  function requireAuthIfNeeded(): boolean {
    if (state?.auth?.required && !state.auth.authenticated) {
      setAuthError(null);
      setAuthModalOpen(true);
      return true;
    }
    return false;
  }

  async function apiMutate(url: string, init: RequestInit): Promise<Response> {
    const res = await fetch(url, init);
    if (res.status === 401) {
      setAuthError('Admin sign-in is required to make changes.');
      setAuthModalOpen(true);
    }
    return res;
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: adminPassword }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error || 'Invalid password');
      return;
    }
    setAdminPassword('');
    setAuthModalOpen(false);
    notify('Signed in as FlagGuard Admin.');
    await loadState();
  }

  async function handleLogout() {
    await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    });
    notify('Signed out.');
    await loadState();
  }

  async function toggleFlag(featureName: string, enabled: boolean) {
    if (requireAuthIfNeeded()) return;
    setBusyFlag(featureName);
    try {
      const res = await apiMutate('/api/flags/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featureName, enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Toggle failed');
      notify(
        enabled
          ? `Enabled "${featureName}" in Flagsmith — Guard Engine is monitoring telemetry.`
          : `Disabled "${featureName}" in Flagsmith.`
      );
      await loadState();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to toggle flag');
    } finally {
      setBusyFlag(null);
    }
  }

  async function setVariantAllocation(featureName: string, variant: string, percentageAllocation: number) {
    if (requireAuthIfNeeded()) return;
    setBusyFlag(featureName);
    try {
      const res = await apiMutate('/api/flags/variant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featureName, variant, percentageAllocation }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Variant update failed');
      notify(`Updated "${featureName}" variant "${variant}" to ${percentageAllocation}% in Flagsmith.`);
      await loadState();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update variant');
    } finally {
      setBusyFlag(null);
    }
  }

  async function runAction(action: string) {
    if (requireAuthIfNeeded()) return;
    await apiMutate('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    await loadState();
  }

  async function saveRule(rule: GuardRule) {
    if (requireAuthIfNeeded()) return;
    const res = await apiMutate('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rule),
    });
    if (res.ok) {
      notify(`Saved guardrail for "${rule.featureName}".`);
      await loadState();
    }
  }

  async function deleteRule(id: string) {
    if (requireAuthIfNeeded()) return;
    const res = await apiMutate(`/api/rules?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      notify('Removed guardrail.');
      await loadState();
    }
  }

  async function startCanary(featureName: string, steps: number[], stepIntervalSeconds: number) {
    if (requireAuthIfNeeded()) return;
    const res = await apiMutate('/api/canary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', featureName, steps, stepIntervalSeconds }),
    });
    if (res.ok) {
      notify(`Started canary rollout for "${featureName}" (${steps.join('% → ')}%).`);
      await loadState();
    }
  }

  async function resetCanary(featureName: string) {
    if (requireAuthIfNeeded()) return;
    const res = await apiMutate('/api/canary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset', featureName }),
    });
    if (res.ok) {
      notify(`Reset canary for "${featureName}" to 0%.`);
      await loadState();
    }
  }

  async function deleteCanary(id: string) {
    if (requireAuthIfNeeded()) return;
    await apiMutate(`/api/canary?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadState();
  }

  async function testAlertWebhook() {
    if (requireAuthIfNeeded()) return;
    const res = await apiMutate('/api/webhooks/alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'firing',
        alerts: [
          {
            status: 'firing',
            labels: { alertname: 'HighCheckout5xxRate', flag: 'new_checkout_v2' },
            annotations: { summary: 'Alertmanager webhook triggered instant rollback' },
          },
        ],
      }),
    });
    const data = await res.json();
    notify(
      res.ok
        ? `Alert webhook processed (${data.source}): disabled "${data.featureName}" in Flagsmith.`
        : data.error || 'Webhook test failed.'
    );
    await loadState();
  }

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white text-[17px] text-[#707070]">
        Connecting to Self-Hosted Flagsmith &amp; FlagGuard Engine...
      </div>
    );
  }

  const latestSample = state.telemetryHistory[state.telemetryHistory.length - 1];
  const errPct = latestSample?.errorRatePct ?? 0;
  const p95 = latestSample?.p95LatencyMs ?? 0;
  const activeRulesCount = state.guardRules.filter((r) => r.enabled).length;
  const activeCanariesCount = state.canaryRollouts.filter((c) => c.status === 'running').length;
  const primaryThreshold = state.guardRules[0]?.maxErrorRatePct ?? 5;
  const isUnhealthy = errPct > primaryThreshold || p95 > 450;
  const cohortSlices = latestSample?.cohorts ? Object.values(latestSample.cohorts) : [];

  const tabs: Array<{ id: TabId; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'aws', label: 'AWS Cloud', count: state.aws?.bindings?.length || undefined },
    { id: 'guardrails', label: 'Guardrails', count: state.flags.length },
    { id: 'canaries', label: 'Canaries', count: activeCanariesCount || undefined },
    { id: 'incidents', label: 'Incidents', count: state.incidents.length || undefined },
    { id: 'integrations', label: 'Integrations' },
    { id: 'docs', label: 'Docs' },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#1d1d1f]">
      {/* Sticky Product Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-[#d6d6d6]/70 bg-[#fafafc]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              onClick={() => setActiveTab('overview')}
              className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[15px] font-semibold tracking-tight text-[#1d1d1f]"
            >
              <Shield className="h-4 w-4 shrink-0 stroke-[2]" />
              <span>FlagGuard</span>
            </button>
            <span
              title={`${state.connection.projectName} · ${state.connection.environmentName}`}
              className="hidden max-w-[170px] shrink-0 truncate whitespace-nowrap rounded-full bg-[#e8e8ed] px-2.5 py-0.5 text-[11px] font-medium text-[#474747] xl:inline-block"
            >
              {state.connection.projectName} · {state.connection.environmentName}
            </span>
          </div>

          {/* Primary Segmented Navigation */}
          <nav className="hidden shrink-0 items-center gap-0.5 rounded-full bg-[#e8e8ed]/75 p-1 lg:flex">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] transition xl:px-3 ${
                    active ? 'bg-white font-medium text-[#1d1d1f] shadow-xs' : 'text-[#474747] hover:text-[#1d1d1f]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count !== undefined && (
                    <span
                      className={`numr rounded-full px-1.5 py-0.5 text-[11px] leading-none ${
                        active ? 'bg-[#f5f5f7] text-[#1d1d1f]' : 'bg-white/75 text-[#707070]'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Product Controls */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={() => runAction('toggle_engine')}
              className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[12px] text-[#474747] transition hover:bg-[#e8e8ed]/70 hover:text-[#1d1d1f] sm:inline-flex"
              title="Toggle background guardrail evaluator"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  state.engineRunning ? 'bg-[#0071e3]' : 'bg-[#b64400]'
                }`}
              />
              <span>Engine {state.engineRunning ? 'Active' : 'Paused'}</span>
            </button>
            {state.auth?.required && (
              state.auth.authenticated ? (
                <button
                  onClick={handleLogout}
                  className="shrink-0 whitespace-nowrap rounded-full bg-[#e8e8ed] px-3 py-1.5 text-[12px] font-medium text-[#1d1d1f] transition hover:bg-[#d6d6d6]"
                >
                  Sign Out
                </button>
              ) : (
                <button
                  onClick={() => {
                    setAuthError(null);
                    setAuthModalOpen(true);
                  }}
                  className="shrink-0 whitespace-nowrap rounded-full border border-[#1d1d1f]/25 bg-white px-3 py-1.5 text-[12px] font-medium text-[#1d1d1f] transition hover:border-[#1d1d1f]/60 hover:bg-[#f5f5f7]"
                >
                  Admin Sign In
                </button>
              )
            )}
            <button
              onClick={() => setDemoOpen(true)}
              className="shrink-0 whitespace-nowrap rounded-full bg-[#0071e3] px-3.5 py-1.5 text-[12px] font-medium text-white transition hover:bg-[#0077ed]"
            >
              Demo Sandbox
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Tab Strip */}
        <div className="flex gap-1.5 overflow-x-auto border-t border-[#d6d6d6]/50 px-4 py-2 lg:hidden">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] ${
                  active ? 'bg-[#1d1d1f] font-medium text-white' : 'bg-[#f5f5f7] text-[#474747]'
                }`}
              >
                {tab.label}
                {tab.count !== undefined ? ` (${tab.count})` : ''}
              </button>
            );
          })}
        </div>
      </header>

      {/* Toast / Notice Banner */}
      {(toast || state.lastError) && (
        <div className="mx-auto mt-4 w-full max-w-[1200px] px-6">
          {toast && (
            <div className="rounded-[20px] bg-[#f5f5f7] px-5 py-3 text-[14px] text-[#1d1d1f]">
              {toast}
            </div>
          )}
          {state.lastError && (
            <div className="mt-2 rounded-[20px] bg-[#b64400]/10 px-5 py-3 text-[14px] text-[#b64400]">
              Connection / Engine notice: {state.lastError}
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1200px] flex-1 px-6 py-10">
        {activeTab === 'overview' && (
          <div className="space-y-10">
            {/* Workspace Status Header */}
            <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
              <div>
                <span
                  className={`text-[12px] font-medium ${
                    isUnhealthy ? 'text-[#b64400]' : 'text-[#0066cc]'
                  }`}
                >
                  {isUnhealthy ? 'Threshold Breach Detected' : 'All Guarded Services Healthy'}
                </span>
                <h1 className="font-display mt-1 text-[40px] font-bold leading-[1.08] tracking-[-0.025em] text-[#1d1d1f] sm:text-[52px]">
                  {state.connection.projectName} · {state.connection.environmentName}
                </h1>
                <p className="mt-2 max-w-2xl text-[17px] leading-[1.47] text-[#707070]">
                  Monitoring <strong className="font-medium text-[#1d1d1f]">{state.flags.length} flags</strong> in self-hosted Flagsmith via{' '}
                  <code className="text-[#1d1d1f]">{state.metricSource.type}</code> telemetry
                  {cohortSlices.length > 0 ? ` (${cohortSlices.length} active flag cohorts)` : ''}.
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  onClick={() => setActiveTab('guardrails')}
                  className="rounded-[980px] bg-[#0071e3] px-5 py-2.5 text-[15px] text-white transition hover:bg-[#0077ed]"
                >
                  Manage Guardrails
                </button>
                <button
                  onClick={() => setDemoOpen(true)}
                  className="rounded-[980px] border border-[#1d1d1f]/80 px-5 py-2.5 text-[15px] text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
                >
                  Run Live Demo
                </button>
              </div>
            </div>

            {/* 4 KPI Cards */}
            <div className="grid grid-cols-2 gap-5 lg:grid-cols-4">
              <div className="rounded-[28px] bg-[#f5f5f7] p-7">
                <div className="text-[14px] text-[#707070]">5xx Error Rate</div>
                <div
                  className={`font-display numr mt-2 text-[40px] font-semibold leading-[1.1] ${
                    errPct > primaryThreshold ? 'text-[#b64400]' : 'text-[#1d1d1f]'
                  }`}
                >
                  {errPct.toFixed(2)}%
                </div>
                <div className="numr mt-2 text-[12px] text-[#707070]">
                  {latestSample?.errors5xx ?? 0} errors / {latestSample?.totalRequests ?? 0} reqs
                </div>
              </div>

              <div className="rounded-[28px] bg-[#f5f5f7] p-7">
                <div className="text-[14px] text-[#707070]">P95 Latency</div>
                <div
                  className={`font-display numr mt-2 text-[40px] font-semibold leading-[1.1] ${
                    p95 > 450 ? 'text-[#b64400]' : 'text-[#1d1d1f]'
                  }`}
                >
                  {p95.toFixed(0)} ms
                </div>
                <div className="numr mt-2 text-[12px] text-[#707070]">
                  Avg {(latestSample?.avgLatencyMs ?? 0).toFixed(0)} ms
                </div>
              </div>

              <button
                onClick={() => setActiveTab('guardrails')}
                className="rounded-[28px] bg-[#f5f5f7] p-7 text-left transition hover:bg-[#e8e8ed]"
              >
                <div className="text-[14px] text-[#707070]">Armed Guardrails</div>
                <div className="font-display numr mt-2 text-[40px] font-semibold leading-[1.1] text-[#1d1d1f]">
                  {activeRulesCount}
                </div>
                <div className="mt-2 text-[12px] text-[#0066cc]">View &amp; edit rules ›</div>
              </button>

              <button
                onClick={() => setActiveTab('incidents')}
                className="rounded-[28px] bg-[#f5f5f7] p-7 text-left transition hover:bg-[#e8e8ed]"
              >
                <div className="text-[14px] text-[#707070]">Rollbacks Executed</div>
                <div className="font-display numr mt-2 text-[40px] font-semibold leading-[1.1] text-[#1d1d1f]">
                  {state.incidents.length}
                </div>
                <div className="mt-2 text-[12px] text-[#0066cc]">Inspect incident log ›</div>
              </button>
            </div>

            {/* Live Telemetry Chart */}
            <div className="rounded-[28px] bg-[#f5f5f7] p-7 sm:p-9">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="font-display text-[24px] font-semibold text-[#1d1d1f]">
                    Service Health &amp; Flag Events
                  </h2>
                  <p className="text-[14px] text-[#707070]">
                    Vertical markers show Flagsmith toggles, canary steps, and automatic rollbacks.
                  </p>
                </div>
                <span className="numr text-[12px] text-[#707070]">
                  Last tick {state.lastTickAt ? new Date(state.lastTickAt).toLocaleTimeString() : '—'}
                </span>
              </div>
              <div className="rounded-[20px] bg-white p-5">
                <TelemetryChart
                  samples={state.telemetryHistory}
                  events={state.events}
                  maxErrorRatePct={primaryThreshold}
                />
              </div>
            </div>

            {/* Quick Summary Split: Flag States + Recent Activity */}
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-[28px] bg-[#f5f5f7] p-7">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">Flagsmith Flags</h3>
                  <button
                    onClick={() => setActiveTab('guardrails')}
                    className="text-[14px] text-[#0066cc] hover:underline"
                  >
                    Manage all ›
                  </button>
                </div>
                <div className="space-y-2.5">
                  {state.flags.map((flag) => (
                    <div
                      key={flag.featureId}
                      className="flex items-center justify-between rounded-[16px] bg-white px-4 py-3"
                    >
                      <div>
                        <div className="flex items-center gap-2 text-[14px] font-semibold text-[#1d1d1f]">
                          <span>{flag.name}</span>
                          {flag.type === 'MULTIVARIATE' && (
                            <span className="rounded-[999px] bg-[#0071e3]/10 px-2 py-0.5 text-[10px] font-medium text-[#0066cc]">
                              MV
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] text-[#707070]">
                          {state.guardRules.some((r) => r.featureName === flag.name)
                            ? 'Protected by guardrail'
                            : 'Unprotected'}
                        </div>
                      </div>
                      <button
                        onClick={() => toggleFlag(flag.name, !flag.enabled)}
                        disabled={busyFlag === flag.name}
                        className={`rounded-[980px] px-3.5 py-1 text-[12px] font-medium transition ${
                          flag.enabled
                            ? 'bg-[#1d1d1f] text-white hover:bg-[#474747]'
                            : 'bg-[#e8e8ed] text-[#474747] hover:bg-[#d6d6d6]'
                        }`}
                      >
                        {flag.enabled ? 'On' : 'Off'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-[28px] bg-[#f5f5f7] p-7">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">Recent Activity</h3>
                  <button
                    onClick={() => setActiveTab('incidents')}
                    className="text-[14px] text-[#0066cc] hover:underline"
                  >
                    Full log ›
                  </button>
                </div>
                {state.events.length === 0 ? (
                  <div className="rounded-[16px] bg-white p-5 text-[14px] text-[#707070]">
                    No events yet. Open <strong>Demo Sandbox</strong> in the top-right to trigger a test rollout, multivariate test, or canary.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {state.events.slice(0, 5).map((evt) => (
                      <div
                        key={evt.id}
                        className="flex items-start justify-between gap-3 rounded-[16px] bg-white px-4 py-3 text-[13px]"
                      >
                        <div>
                          <span
                            className={`mr-2 font-medium ${
                              evt.type === 'AUTO_ROLLBACK' ? 'text-[#b64400]' : 'text-[#0066cc]'
                            }`}
                          >
                            {evt.type}
                          </span>
                          <span className="text-[#1d1d1f]">{evt.message}</span>
                        </div>
                        <span className="numr shrink-0 text-[12px] text-[#707070]">
                          {new Date(evt.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'aws' && (
          <AwsTab
            aws={state.aws}
            flags={state.flags}
            onDiscover={async () => {
              if (requireAuthIfNeeded()) return;
              await apiMutate('/api/aws', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'discover' }),
              });
              notify('Scanned AWS Lambda & ECS resources.');
              await loadState();
            }}
            onSyncEdge={async () => {
              if (requireAuthIfNeeded()) return;
              const res = await apiMutate('/api/aws', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'sync_edge' }),
              });
              const data = await res.json();
              if (res.ok) notify(`Synced ${data.synced} flags to AWS DynamoDB.`);
              await loadState();
            }}
            onInvokeLambda={async () => {
              if (requireAuthIfNeeded()) return;
              const res = await apiMutate('/api/aws', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'invoke_lambda' }),
              });
              const data = await res.json();
              if (res.ok && data.sample) {
                notify(`Invoked AWS Lambda (${data.sample.flagSource} in ${data.sample.edgeCacheReadMs}ms).`);
              }
              await loadState();
            }}
            onBindWorkload={async (featureName, workloadKind, workloadName, thresholdPct, metricMode) => {
              if (requireAuthIfNeeded()) return;
              const res = await apiMutate('/api/aws', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'bind', featureName, workloadKind, workloadName, thresholdPct, metricMode }),
              });
              const data = await res.json();
              if (res.ok) notify(`Provisioned CloudWatch Alarm "${data.binding.alarmName}".`);
              else notify(data.error || 'Failed to provision CloudWatch Alarm.');
              await loadState();
            }}
            onUnbindAlarm={async (alarmName) => {
              if (requireAuthIfNeeded()) return;
              await apiMutate('/api/aws', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'unbind', alarmName }),
              });
              notify(`Removed CloudWatch Alarm "${alarmName}".`);
              await loadState();
            }}
          />
        )}

        {activeTab === 'guardrails' && (
          <GuardrailsTab
            flags={state.flags}
            rules={state.guardRules}
            busyFlag={busyFlag}
            onToggleFlag={toggleFlag}
            onSetVariant={setVariantAllocation}
            onSaveRule={saveRule}
            onDeleteRule={deleteRule}
            onRefreshFlags={() => runAction('trigger_tick')}
          />
        )}

        {activeTab === 'canaries' && (
          <CanariesTab
            flags={state.flags}
            canaries={state.canaryRollouts}
            onStartCanary={startCanary}
            onResetCanary={resetCanary}
            onDeleteCanary={deleteCanary}
          />
        )}

        {activeTab === 'incidents' && (
          <IncidentsTab
            incidents={state.incidents}
            events={state.events}
            onClearIncidents={() => runAction('clear_incidents')}
          />
        )}

        {activeTab === 'integrations' && (
          <IntegrationsTab
            connection={state.connection}
            metricSource={state.metricSource}
            alerts={state.alerts}
            onSaved={loadState}
            onTestAlertWebhook={testAlertWebhook}
            onRequireAuth={() => {
              setAuthError('Admin sign-in is required to update integrations.');
              setAuthModalOpen(true);
            }}
          />
        )}

        {activeTab === 'docs' && <DocsTab flagsmithPublicUrl={state.connection.flagsmithPublicUrl} />}
      </main>

      {/* Clean Minimal Footer */}
      <footer className="border-t border-[#d6d6d6] bg-[#f5f5f7] py-8">
        <div className="mx-auto flex max-w-[1200px] flex-col justify-between gap-4 px-6 text-[12px] text-[#707070] sm:flex-row sm:items-center">
          <p>
            FlagGuard · Open-source Guarded Rollouts for Self-Hosted Flagsmith · CLI:{' '}
            <code className="text-[#1d1d1f]">node cli/flagguard.mjs status</code>
          </p>
          <div className="flex gap-5">
            <a
              href={state.connection.flagsmithPublicUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[#0066cc] hover:underline"
            >
              Open Flagsmith UI ›
            </a>
            <button onClick={() => setDemoOpen(true)} className="text-[#0066cc] hover:underline">
              Demo Sandbox ›
            </button>
          </div>
        </div>
      </footer>

      <DemoDrawer
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        state={state}
        busyFlag={busyFlag}
        onToggleFlag={toggleFlag}
        onTriggerExperimentDemo={() => setVariantAllocation('checkout_cta_experiment', 'one_click_pay', 50)}
        onToggleSimulator={() => runAction('toggle_simulator')}
        onStartCanary={() => startCanary('express_shipping_banner', [10, 25, 50, 100], 8)}
        onTestAlertWebhook={testAlertWebhook}
      />

      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1d1f]/40 p-4 backdrop-blur-md">
          <form onSubmit={handleLogin} className="w-full max-w-sm space-y-4 rounded-[28px] bg-white p-7">
            <h3 className="font-display text-[24px] font-semibold text-[#1d1d1f]">Admin Sign In</h3>
            <p className="text-[14px] text-[#707070]">
              Enter your FlagGuard admin password to toggle flags, modify guardrails, or run rollouts.
            </p>
            <input
              type="password"
              autoFocus
              required
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Admin password"
              className="w-full rounded-[10px] border border-[#d6d6d6] bg-[#f5f5f7] px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:bg-white focus:outline-none"
            />
            {authError && <p className="text-[13px] text-[#b64400]">{authError}</p>}
            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="rounded-[980px] border border-[#1d1d1f]/80 px-4 py-2 text-[14px] text-[#1d1d1f]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-[980px] bg-[#0071e3] px-5 py-2 text-[14px] text-white hover:bg-[#0077ed]"
              >
                Sign In
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
