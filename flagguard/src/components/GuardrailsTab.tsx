'use client';

import React, { useState } from 'react';
import { Sliders, Plus, Trash2 } from 'lucide-react';
import type { FlagStateSummary, GuardRule } from '@/lib/types';

interface Props {
  flags: FlagStateSummary[];
  rules: GuardRule[];
  busyFlag: string | null;
  onToggleFlag: (featureName: string, enabled: boolean) => void;
  onSetVariant: (featureName: string, variant: string, percentageAllocation: number) => Promise<void>;
  onSaveRule: (rule: GuardRule) => Promise<void>;
  onDeleteRule: (ruleId: string) => Promise<void>;
  onRefreshFlags: () => Promise<void>;
}

export function GuardrailsTab({
  flags,
  rules,
  busyFlag,
  onToggleFlag,
  onSetVariant,
  onSaveRule,
  onDeleteRule,
  onRefreshFlags,
}: Props) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'protected' | 'enabled'>('all');
  const [editingRule, setEditingRule] = useState<GuardRule | null>(null);
  const [syncing, setSyncing] = useState(false);

  const filtered = flags.filter((f) => {
    const matchesText =
      f.name.toLowerCase().includes(search.toLowerCase()) ||
      (f.description || '').toLowerCase().includes(search.toLowerCase());
    if (!matchesText) return false;
    if (filterMode === 'protected') return rules.some((r) => r.featureName === f.name);
    if (filterMode === 'enabled') return f.enabled;
    return true;
  });

  async function handleSync() {
    setSyncing(true);
    await onRefreshFlags();
    setSyncing(false);
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h2 className="font-display text-[32px] font-semibold leading-[1.15] tracking-[0.004em] text-[#1d1d1f]">
            Flags &amp; Guardrails
          </h2>
          <p className="mt-1.5 text-[17px] text-[#707070]">
            Control standard and multivariate Flagsmith flags and attach automated error or latency thresholds.
          </p>
        </div>

        <button
          onClick={handleSync}
          disabled={syncing}
          className="shrink-0 rounded-[980px] border border-[#1d1d1f]/80 px-4 py-2 text-[14px] text-[#1d1d1f] transition hover:bg-[#f5f5f7] disabled:opacity-50"
        >
          {syncing ? 'Syncing...' : 'Sync from Flagsmith'}
        </button>
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-col gap-3 rounded-[28px] bg-[#f5f5f7] p-4 sm:flex-row sm:items-center sm:justify-between">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search flags by name or description..."
          className="w-full rounded-[980px] bg-white px-4 py-2 text-[14px] text-[#1d1d1f] placeholder:text-[#707070] focus:outline-none focus:ring-2 focus:ring-[#0071e3] sm:max-w-sm"
        />
        <div className="flex items-center gap-1.5 rounded-[980px] bg-white p-1">
          {(['all', 'protected', 'enabled'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setFilterMode(mode)}
              className={`rounded-[980px] px-3.5 py-1.5 text-[13px] capitalize transition ${
                filterMode === mode ? 'bg-[#1d1d1f] text-white' : 'text-[#474747] hover:text-[#1d1d1f]'
              }`}
            >
              {mode === 'all' ? `All (${flags.length})` : mode}
            </button>
          ))}
        </div>
      </div>

      {/* Flags List */}
      {filtered.length === 0 ? (
        <div className="rounded-[28px] bg-[#f5f5f7] p-10 text-center text-[15px] text-[#707070]">
          No flags match your filter. Check your Flagsmith connection in <strong>Integrations</strong>.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((flag) => {
            const rule = rules.find((r) => r.featureName === flag.name);
            const isMultivariate = flag.type === 'MULTIVARIATE' && (flag.variants?.length || 0) > 0;
            const totalVariantPct = (flag.variants || []).reduce((sum, v) => sum + v.percentageAllocation, 0);
            const controlPct = Math.max(0, 100 - totalVariantPct);

            return (
              <div
                key={flag.featureId}
                className="flex flex-col justify-between gap-5 rounded-[28px] bg-[#f5f5f7] p-7 lg:flex-row lg:items-center"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-display text-[21px] font-semibold text-[#1d1d1f]">{flag.name}</span>
                    <span
                      className={`rounded-[36px] px-2.5 py-0.5 text-[12px] font-medium ${
                        flag.enabled ? 'bg-[#1d1d1f] text-white' : 'bg-[#e8e8ed] text-[#474747]'
                      }`}
                    >
                      {flag.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                    {isMultivariate && (
                      <span className="rounded-[36px] bg-[#0071e3]/12 px-2.5 py-0.5 text-[12px] font-medium text-[#0066cc]">
                        Multivariate
                      </span>
                    )}
                    {flag.value !== null && flag.value !== '' && (
                      <span className="rounded-[36px] bg-white px-2.5 py-0.5 text-[12px] text-[#474747]">
                        {isMultivariate ? 'control' : 'value'}: <code>{String(flag.value)}</code>
                      </span>
                    )}
                    {rule && rule.currentBreachStreak > 0 && (
                      <span className="numr rounded-[36px] bg-[#b64400]/10 px-2.5 py-0.5 text-[12px] font-medium text-[#b64400]">
                        Breach {rule.currentBreachStreak}/{rule.consecutiveBreachesRequired}
                      </span>
                    )}
                  </div>

                  <p className="text-[14px] text-[#707070]">{flag.description || 'Managed in Flagsmith'}</p>

                  {isMultivariate && flag.variants && (
                    <div className="numr flex flex-wrap items-center gap-2 pt-1 text-[12px]">
                      <span className="rounded-[999px] bg-white px-3 py-1 text-[#474747]">
                        {String(flag.value || 'control')}: <strong className="text-[#1d1d1f]">{controlPct}%</strong>
                      </span>
                      {flag.variants.map((v) => (
                        <div key={v.optionId} className="flex items-center gap-1.5 rounded-[999px] bg-white px-3 py-1">
                          <span className="text-[#1d1d1f]">
                            {v.value}: <strong>{v.percentageAllocation}%</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => onSetVariant(flag.name, v.value, v.percentageAllocation > 0 ? 0 : 50)}
                            disabled={busyFlag === flag.name}
                            className="ml-1 rounded-[999px] bg-[#f5f5f7] px-2 py-0.5 text-[11px] text-[#0066cc] hover:bg-[#e8e8ed]"
                          >
                            {v.percentageAllocation > 0 ? 'Zero to 0%' : 'Test 50%'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {rule ? (
                    <div className="numr flex flex-wrap items-center gap-3 pt-1 text-[13px] text-[#474747]">
                      {rule.targetVariant && (
                        <span className="rounded-[10px] bg-white px-3 py-1">
                          Variant: <strong className="text-[#0066cc]">{rule.targetVariant}</strong>
                        </span>
                      )}
                      <span className="rounded-[10px] bg-white px-3 py-1">
                        Max Error: <strong className="text-[#1d1d1f]">{rule.maxErrorRatePct}%</strong>
                      </span>
                      <span className="rounded-[10px] bg-white px-3 py-1">
                        Max P95: <strong className="text-[#1d1d1f]">{rule.maxP95LatencyMs}ms</strong>
                      </span>
                      <span className="rounded-[10px] bg-white px-3 py-1">
                        Breaches: <strong className="text-[#1d1d1f]">{rule.consecutiveBreachesRequired}</strong>
                      </span>
                      <span className="rounded-[10px] bg-white px-3 py-1">
                        Auto-Rollback:{' '}
                        <strong className={rule.autoRollback && rule.enabled ? 'text-[#0066cc]' : 'text-[#707070]'}>
                          {rule.enabled && rule.autoRollback ? 'Armed' : 'Off'}
                        </strong>
                      </span>
                    </div>
                  ) : (
                    <div className="text-[13px] text-[#707070]">
                      No guardrail attached — toggling this flag will not auto-rollback on error spikes.
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                  <button
                    onClick={() =>
                      setEditingRule(
                        rule || {
                          id: '',
                          featureName: flag.name,
                          targetVariant: isMultivariate ? flag.variants?.[0]?.value || '' : undefined,
                          maxErrorRatePct: 5,
                          maxP95LatencyMs: 450,
                          minSampleRequests: 5,
                          consecutiveBreachesRequired: 2,
                          enabled: true,
                          autoRollback: true,
                          currentBreachStreak: 0,
                          lastTriggeredAt: null,
                        }
                      )
                    }
                    className="flex items-center gap-1.5 rounded-[980px] bg-[#e8e8ed] px-4 py-2 text-[14px] text-[#1d1d1f] transition hover:bg-[#d6d6d6]"
                  >
                    {rule ? <Sliders className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                    {rule ? 'Configure Guard' : 'Add Guardrail'}
                  </button>

                  {rule && (
                    <button
                      onClick={() => onDeleteRule(rule.id)}
                      className="rounded-full bg-white p-2 text-[#707070] transition hover:text-[#b64400]"
                      title="Remove guardrail"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}

                  <button
                    onClick={() => onToggleFlag(flag.name, !flag.enabled)}
                    disabled={busyFlag === flag.name}
                    className={`rounded-[980px] px-5 py-2 text-[14px] transition disabled:opacity-50 ${
                      flag.enabled
                        ? 'border border-[#1d1d1f]/80 text-[#1d1d1f] hover:bg-white'
                        : 'bg-[#0071e3] text-white hover:bg-[#0077ed]'
                    }`}
                  >
                    {busyFlag === flag.name ? 'Updating...' : flag.enabled ? 'Turn Off' : 'Turn On'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editingRule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1d1f]/40 p-4 backdrop-blur-md">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await onSaveRule(editingRule);
              setEditingRule(null);
            }}
            className="w-full max-w-md space-y-4 rounded-[28px] bg-white p-7"
          >
            <h3 className="font-display text-[24px] font-semibold text-[#1d1d1f]">
              Guardrail · {editingRule.featureName}
            </h3>
            <p className="text-[14px] text-[#707070]">
              When this flag or multivariate variant breaches either threshold, FlagGuard rolls it back in Flagsmith.
            </p>
            <label className="block text-[12px] font-medium text-[#474747]">
              Target Multivariate Variant (optional — leave blank for boolean flag)
              <input
                type="text"
                placeholder="e.g. one_click_pay or all_variants"
                value={editingRule.targetVariant || ''}
                onChange={(e) => setEditingRule({ ...editingRule, targetVariant: e.target.value })}
                className="mt-1.5 w-full rounded-[10px] border border-[#d6d6d6] bg-[#f5f5f7] px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:bg-white focus:outline-none"
              />
            </label>
            <label className="block text-[12px] font-medium text-[#474747]">
              Max 5xx Error Rate (%)
              <input
                type="number"
                step="0.5"
                value={editingRule.maxErrorRatePct}
                onChange={(e) => setEditingRule({ ...editingRule, maxErrorRatePct: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-[10px] border border-[#d6d6d6] bg-[#f5f5f7] px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:bg-white focus:outline-none"
              />
            </label>
            <label className="block text-[12px] font-medium text-[#474747]">
              Max P95 Latency (ms)
              <input
                type="number"
                step="10"
                value={editingRule.maxP95LatencyMs}
                onChange={(e) => setEditingRule({ ...editingRule, maxP95LatencyMs: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-[10px] border border-[#d6d6d6] bg-[#f5f5f7] px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:bg-white focus:outline-none"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[12px] font-medium text-[#474747]">
                Min Sample Requests
                <input
                  type="number"
                  min="1"
                  value={editingRule.minSampleRequests}
                  onChange={(e) => setEditingRule({ ...editingRule, minSampleRequests: Number(e.target.value) })}
                  className="mt-1.5 w-full rounded-[10px] border border-[#d6d6d6] bg-[#f5f5f7] px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:bg-white focus:outline-none"
                />
              </label>
              <label className="block text-[12px] font-medium text-[#474747]">
                Consecutive Breaches
                <input
                  type="number"
                  min="1"
                  max="10"
                  value={editingRule.consecutiveBreachesRequired}
                  onChange={(e) =>
                    setEditingRule({ ...editingRule, consecutiveBreachesRequired: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full rounded-[10px] border border-[#d6d6d6] bg-[#f5f5f7] px-3.5 py-2.5 text-[14px] text-[#1d1d1f] focus:border-[#0071e3] focus:bg-white focus:outline-none"
                />
              </label>
            </div>
            <div className="flex items-center justify-between pt-1 text-[14px] text-[#1d1d1f]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={editingRule.enabled}
                  onChange={(e) => setEditingRule({ ...editingRule, enabled: e.target.checked })}
                />
                Guardrail Enabled
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={editingRule.autoRollback}
                  onChange={(e) => setEditingRule({ ...editingRule, autoRollback: e.target.checked })}
                />
                Auto-Rollback
              </label>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="rounded-[980px] border border-[#1d1d1f]/80 px-5 py-2 text-[14px] text-[#1d1d1f]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-[980px] bg-[#0071e3] px-5 py-2 text-[14px] text-white hover:bg-[#0077ed]"
              >
                Save Guardrail
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
