'use client';

import React from 'react';
import { X } from 'lucide-react';
import type { FlagGuardState } from '@/lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  state: FlagGuardState;
  busyFlag: string | null;
  onToggleFlag: (featureName: string, enabled: boolean) => Promise<void>;
  onTriggerExperimentDemo: () => Promise<void>;
  onToggleSimulator: () => Promise<void>;
  onStartCanary: () => Promise<void>;
  onTestAlertWebhook: () => Promise<void>;
}

export function DemoDrawer({
  open,
  onClose,
  state,
  busyFlag,
  onToggleFlag,
  onTriggerExperimentDemo,
  onToggleSimulator,
  onStartCanary,
  onTestAlertWebhook,
}: Props) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#1d1d1f]/35 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col justify-between overflow-y-auto bg-white p-7">
        <div className="space-y-6">
          <div className="flex items-start justify-between">
            <div>
              <span className="text-[12px] font-medium text-[#0066cc]">Interactive Sandbox</span>
              <h2 className="font-display mt-0.5 text-[28px] font-semibold text-[#1d1d1f]">Demo Scenarios</h2>
              <p className="mt-1 text-[14px] text-[#707070]">
                Run guided scenarios against the bundled FlagShop microservice and self-hosted Flagsmith.
              </p>
            </div>
            <button
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8e8ed] text-[#474747] hover:bg-[#d6d6d6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Traffic Simulator Toggle */}
          <div className="flex items-center justify-between rounded-[20px] bg-[#f5f5f7] p-5">
            <div>
              <div className="text-[15px] font-semibold text-[#1d1d1f]">FlagShop Traffic Generator</div>
              <div className="text-[13px] text-[#707070]">
                {state.simulatorRunning ? 'Sending live checkout requests every 2s' : 'Paused'}
              </div>
            </div>
            <button
              onClick={onToggleSimulator}
              className={`rounded-[980px] px-4 py-1.5 text-[13px] ${
                state.simulatorRunning
                  ? 'bg-[#1d1d1f] text-white'
                  : 'border border-[#1d1d1f]/80 text-[#1d1d1f]'
              }`}
            >
              {state.simulatorRunning ? 'Pause' : 'Start'}
            </button>
          </div>

          {/* Scenario 1 */}
          <div className="rounded-[20px] bg-[#f5f5f7] p-5 space-y-3">
            <div className="text-[12px] font-medium text-[#b64400]">Scenario 1 · Error Spike</div>
            <h3 className="font-display text-[19px] font-semibold text-[#1d1d1f]">Broken Checkout Rollout</h3>
            <p className="text-[13px] leading-[1.45] text-[#707070]">
              Turns <code className="text-[#1d1d1f]">new_checkout_v2</code> ON in Flagsmith (~32% HTTP 502 rate). FlagGuard isolates the flag, spares healthy flags, and disables it automatically.
            </p>
            <button
              onClick={async () => {
                await onToggleFlag('new_checkout_v2', true);
                onClose();
              }}
              disabled={busyFlag === 'new_checkout_v2'}
              className="w-full rounded-[980px] bg-[#0071e3] py-2 text-[14px] text-white hover:bg-[#0077ed] disabled:opacity-50"
            >
              Trigger Error Rollout
            </button>
          </div>

          {/* Scenario 2 */}
          <div className="rounded-[20px] bg-[#f5f5f7] p-5 space-y-3">
            <div className="text-[12px] font-medium text-[#b64400]">Scenario 2 · Latency Spike</div>
            <h3 className="font-display text-[19px] font-semibold text-[#1d1d1f]">Slow ML Fraud Scorer</h3>
            <p className="text-[13px] leading-[1.45] text-[#707070]">
              Turns <code className="text-[#1d1d1f]">ai_fraud_scorer</code> ON (+500–850ms latency). FlagGuard catches p95 &gt; 450ms and rolls it back.
            </p>
            <button
              onClick={async () => {
                await onToggleFlag('ai_fraud_scorer', true);
                onClose();
              }}
              disabled={busyFlag === 'ai_fraud_scorer'}
              className="w-full rounded-[980px] border border-[#1d1d1f]/80 py-2 text-[14px] text-[#1d1d1f] hover:bg-white disabled:opacity-50"
            >
              Trigger Latency Rollout
            </button>
          </div>

          {/* Scenario 3 */}
          <div className="rounded-[20px] bg-[#f5f5f7] p-5 space-y-3">
            <div className="text-[12px] font-medium text-[#0066cc]">Scenario 3 · Safe Canary</div>
            <h3 className="font-display text-[19px] font-semibold text-[#1d1d1f]">Progressive 10% → 100%</h3>
            <p className="text-[13px] leading-[1.45] text-[#707070]">
              Steps <code className="text-[#1d1d1f]">express_shipping_banner</code> via a dedicated Flagsmith <code className="text-[#1d1d1f]">PERCENTAGE_SPLIT</code> segment while telemetry stays green.
            </p>
            <button
              onClick={async () => {
                await onStartCanary();
                onClose();
              }}
              className="w-full rounded-[980px] border border-[#1d1d1f]/80 py-2 text-[14px] text-[#1d1d1f] hover:bg-white"
            >
              Start Safe Canary
            </button>
          </div>

          {/* Scenario 4 */}
          <div className="rounded-[20px] bg-[#f5f5f7] p-5 space-y-3">
            <div className="text-[12px] font-medium text-[#0066cc]">Scenario 4 · Multivariate Rollout Safety</div>
            <h3 className="font-display text-[19px] font-semibold text-[#1d1d1f]">Isolate Broken Variant</h3>
            <p className="text-[13px] leading-[1.45] text-[#707070]">
              Splits multivariate flag <code className="text-[#1d1d1f]">checkout_cta_experiment</code> 50/50 between <code className="text-[#1d1d1f]">control</code> and <code className="text-[#1d1d1f]">one_click_pay</code>. FlagGuard monitors per-variant 5xx/latency health and zeros ONLY <code className="text-[#1d1d1f]">one_click_pay</code>, keeping <code className="text-[#1d1d1f]">control</code> live.
            </p>
            <button
              onClick={async () => {
                await onTriggerExperimentDemo();
                onClose();
              }}
              disabled={busyFlag === 'checkout_cta_experiment'}
              className="w-full rounded-[980px] border border-[#1d1d1f]/80 py-2 text-[14px] text-[#1d1d1f] hover:bg-white disabled:opacity-50"
            >
              Launch 50/50 Variant Test
            </button>
          </div>

          {/* Scenario 5 */}
          <div className="rounded-[20px] bg-[#f5f5f7] p-5 space-y-3">
            <div className="text-[12px] font-medium text-[#474747]">Scenario 5 · External Alert</div>
            <h3 className="font-display text-[19px] font-semibold text-[#1d1d1f]">Alertmanager Webhook</h3>
            <p className="text-[13px] leading-[1.45] text-[#707070]">
              Simulates an inbound Prometheus Alertmanager payload hitting <code className="text-[#1d1d1f]">/api/webhooks/alert</code>.
            </p>
            <button
              onClick={async () => {
                await onTestAlertWebhook();
                onClose();
              }}
              className="w-full rounded-[980px] border border-[#1d1d1f]/80 py-2 text-[14px] text-[#1d1d1f] hover:bg-white"
            >
              Send Alert Webhook
            </button>
          </div>
        </div>

        {/* Flagsmith Credentials Footer */}
        <div className="mt-6 rounded-[20px] bg-[#f5f5f7] p-4 text-[12px] text-[#707070]">
          <div className="font-medium text-[#1d1d1f]">Self-Hosted Flagsmith Credentials</div>
          {state.connection.demoAdminEmail ? (
            <div className="mt-1">
              Email: <code className="text-[#1d1d1f]">{state.connection.demoAdminEmail}</code>
              <br />
              Password: <code className="text-[#1d1d1f]">{state.connection.demoAdminPassword}</code>
            </div>
          ) : (
            <div className="mt-1">Connected to {state.connection.flagsmithPublicUrl}</div>
          )}
          <a
            href={state.connection.flagsmithPublicUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-block text-[#0066cc] hover:underline"
          >
            Open Flagsmith UI ›
          </a>
        </div>
      </div>
    </div>
  );
}
