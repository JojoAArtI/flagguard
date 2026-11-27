'use client';

import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { CanaryRollout, FlagStateSummary } from '@/lib/types';

interface Props {
  flags: FlagStateSummary[];
  canaries: CanaryRollout[];
  onStartCanary: (featureName: string, steps: number[], intervalSec: number) => Promise<void>;
  onResetCanary: (featureName: string) => Promise<void>;
  onDeleteCanary: (id: string) => Promise<void>;
}

export function CanariesTab({ flags, canaries, onStartCanary, onResetCanary, onDeleteCanary }: Props) {
  const [selectedFlag, setSelectedFlag] = useState<string>(flags[0]?.name || 'express_shipping_banner');
  const [stepsInput, setStepsInput] = useState('10, 25, 50, 100');
  const [intervalSec, setIntervalSec] = useState(8);
  const [submitting, setSubmitting] = useState(false);

  async function handleLaunch(e: React.FormEvent) {
    e.preventDefault();
    const target = selectedFlag || flags[0]?.name;
    if (!target) return;
    const parsedSteps = stepsInput
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => !Number.isNaN(n) && n > 0 && n <= 100);
    if (parsedSteps.length === 0) return;

    setSubmitting(true);
    await onStartCanary(target, parsedSteps, intervalSec);
    setSubmitting(false);
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-[32px] font-semibold leading-[1.15] tracking-[0.004em] text-[#1d1d1f]">
          Progressive Canary Rollouts
        </h2>
        <p className="mt-1.5 text-[17px] text-[#707070]">
          Automatically step Flagsmith <code className="text-[#1d1d1f]">PERCENTAGE_SPLIT</code> segments while service metrics remain healthy. If a guardrail trips, traffic drops back to 0%.
        </p>
      </div>

      {/* Create / Launch Canary Form */}
      <form onSubmit={handleLaunch} className="rounded-[28px] bg-[#f5f5f7] p-7">
        <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">Launch a Canary Rollout</h3>
        <div className="mt-4 grid gap-4 sm:grid-cols-4 sm:items-end">
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Target Flag</span>
            <select
              value={selectedFlag}
              onChange={(e) => setSelectedFlag(e.target.value)}
              className="w-full rounded-[10px] border border-[#d6d6d6] bg-white px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:outline-none"
            >
              {flags.map((f) => (
                <option key={f.featureId} value={f.name}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Rollout Steps (%)</span>
            <input
              value={stepsInput}
              onChange={(e) => setStepsInput(e.target.value)}
              placeholder="10, 25, 50, 100"
              className="numr w-full rounded-[10px] border border-[#d6d6d6] bg-white px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Step Interval (seconds)</span>
            <input
              type="number"
              min="3"
              max="3600"
              value={intervalSec}
              onChange={(e) => setIntervalSec(Number(e.target.value))}
              className="numr w-full rounded-[10px] border border-[#d6d6d6] bg-white px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={submitting || flags.length === 0}
            className="rounded-[980px] bg-[#0071e3] px-5 py-2.5 text-[14px] text-white transition hover:bg-[#0077ed] disabled:opacity-50"
          >
            {submitting ? 'Starting...' : 'Start Canary'}
          </button>
        </div>
      </form>

      {/* Active & Historical Canaries */}
      <div className="grid gap-5 md:grid-cols-2">
        {canaries.map((c) => (
          <div key={c.id} className="rounded-[28px] bg-[#f5f5f7] p-7">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">{c.featureName}</h3>
                <p className="numr mt-1 text-[13px] text-[#707070]">
                  Step every {c.stepIntervalSeconds}s · Current split: <strong className="text-[#1d1d1f]">{c.currentPercentage}%</strong>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-[36px] px-3 py-1 text-[12px] font-medium capitalize ${
                    c.status === 'rolled_back'
                      ? 'bg-[#b64400]/15 text-[#b64400]'
                      : c.status === 'running' || c.status === 'completed'
                      ? 'bg-[#0071e3] text-white'
                      : 'bg-[#e8e8ed] text-[#474747]'
                  }`}
                >
                  {c.status.replace('_', ' ')}
                </span>
                <button
                  onClick={() => onDeleteCanary(c.id)}
                  className="rounded-full bg-white p-1.5 text-[#707070] transition hover:text-[#b64400]"
                  title="Delete rollout"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-4 gap-2">
              {c.steps.map((step, idx) => {
                const reached = c.currentPercentage >= step && c.status !== 'idle';
                return (
                  <div
                    key={idx}
                    className={`numr rounded-[999px] py-2 text-center text-[13px] transition ${
                      reached ? 'bg-[#0071e3] text-white' : 'bg-white text-[#707070]'
                    }`}
                  >
                    {step}%
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex gap-2.5">
              <button
                onClick={() => onStartCanary(c.featureName, c.steps, c.stepIntervalSeconds)}
                className="flex-1 rounded-[980px] bg-[#0071e3] px-4 py-2 text-[14px] text-white transition hover:bg-[#0077ed]"
              >
                {c.status === 'running' ? 'Restart' : 'Start Rollout'}
              </button>
              <button
                onClick={() => onResetCanary(c.featureName)}
                className="rounded-[980px] border border-[#1d1d1f]/80 px-4 py-2 text-[14px] text-[#1d1d1f] transition hover:bg-white"
              >
                Reset to 0%
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
