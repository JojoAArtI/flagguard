'use client';

import React, { useState } from 'react';
import type { FlagEvent, IncidentRecord } from '@/lib/types';

interface Props {
  incidents: IncidentRecord[];
  events: FlagEvent[];
  onClearIncidents: () => Promise<void>;
}

const ATTRIBUTION_LABELS: Record<NonNullable<IncidentRecord['attributionMode']>, string> = {
  cohort_isolated: 'Cohort Isolated',
  change_correlated: 'Change Correlated',
  global_threshold: 'Global Threshold',
  external_alert: 'External Alert',
};

export function IncidentsTab({ incidents, events, onClearIncidents }: Props) {
  const [eventFilter, setEventFilter] = useState<'ALL' | 'AUTO_ROLLBACK' | 'WEBHOOK_RECEIVED' | 'CANARY_STEP'>('ALL');

  const filteredEvents =
    eventFilter === 'ALL' ? events : events.filter((e) => e.type === eventFilter);

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h2 className="font-display text-[32px] font-semibold leading-[1.15] tracking-[0.004em] text-[#1d1d1f]">
            Incidents &amp; Audit Trail
          </h2>
          <p className="mt-1.5 text-[17px] text-[#707070]">
            Forensic record of every automatic rollback, cohort attribution, Flagsmith webhook, and canary progression.
          </p>
        </div>
        {(incidents.length > 0 || events.length > 0) && (
          <button
            onClick={onClearIncidents}
            className="shrink-0 rounded-[980px] border border-[#1d1d1f]/80 px-4 py-2 text-[14px] text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
          >
            Clear History
          </button>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Incidents */}
        <div className="rounded-[28px] bg-[#f5f5f7] p-7">
          <h3 className="font-display mb-4 text-[21px] font-semibold text-[#1d1d1f]">
            Auto-Rollback Incidents ({incidents.length})
          </h3>
          {incidents.length === 0 ? (
            <div className="rounded-[20px] bg-white p-6 text-[14px] text-[#707070]">
              No incidents triggered yet. When a guarded flag or multivariate variant breaches an error or latency threshold, FlagGuard logs the snapshot and causal attribution here.
            </div>
          ) : (
            <div className="max-h-[480px] space-y-3 overflow-y-auto pr-1">
              {incidents.map((inc) => (
                <div key={inc.id} className="rounded-[20px] bg-white p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-semibold text-[#b64400]">
                        {inc.featureName}
                        {inc.variant ? `:${inc.variant}` : ''}
                      </span>
                      {inc.attributionMode && (
                        <span className="rounded-[999px] bg-[#0071e3]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#0066cc]">
                          {ATTRIBUTION_LABELS[inc.attributionMode]}
                        </span>
                      )}
                    </div>
                    <span className="numr text-[12px] text-[#707070]">
                      {new Date(inc.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[14px] text-[#1d1d1f]">{inc.reason}</p>
                  <p className="mt-1 text-[13px] text-[#474747]">{inc.actionTaken}</p>
                  {inc.attributionEvidence && (
                    <p className="mt-2 rounded-[12px] bg-[#f5f5f7] px-3 py-2 text-[12px] text-[#474747]">
                      {inc.attributionEvidence}
                    </p>
                  )}
                  <div className="numr mt-3 flex flex-wrap gap-2 text-[12px] text-[#707070]">
                    <span className="rounded-[999px] bg-[#f5f5f7] px-2.5 py-0.5">
                      5xx: {inc.errorRatePct}%
                    </span>
                    <span className="rounded-[999px] bg-[#f5f5f7] px-2.5 py-0.5">
                      P95: {inc.p95LatencyMs}ms
                    </span>
                    {inc.baselineDelta && (
                      <span className="rounded-[999px] bg-[#f5f5f7] px-2.5 py-0.5">
                        Δ 5xx: {inc.baselineDelta.beforeErrorPct}% → {inc.baselineDelta.afterErrorPct}%
                      </span>
                    )}
                    {inc.notifiedChannels.length > 0 && (
                      <span className="rounded-[999px] bg-[#f5f5f7] px-2.5 py-0.5">
                        Alerted: {inc.notifiedChannels.join(', ')}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Audit Event Stream */}
        <div className="rounded-[28px] bg-[#f5f5f7] p-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">Event Stream</h3>
            <div className="flex gap-1 rounded-[980px] bg-white p-1 text-[12px]">
              {(['ALL', 'AUTO_ROLLBACK', 'WEBHOOK_RECEIVED', 'CANARY_STEP'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setEventFilter(t)}
                  className={`rounded-[980px] px-2.5 py-1 transition ${
                    eventFilter === t ? 'bg-[#1d1d1f] text-white' : 'text-[#707070] hover:text-[#1d1d1f]'
                  }`}
                >
                  {t === 'ALL' ? 'All' : t.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          {filteredEvents.length === 0 ? (
            <div className="rounded-[20px] bg-white p-6 text-[14px] text-[#707070]">
              No matching events recorded yet.
            </div>
          ) : (
            <div className="max-h-[480px] space-y-2.5 overflow-y-auto pr-1">
              {filteredEvents.map((evt) => (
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
  );
}
