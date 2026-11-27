'use client';

import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { AwsConfigState, FlagStateSummary } from '@/lib/types';

interface Props {
  aws: AwsConfigState;
  flags: FlagStateSummary[];
  onDiscover: () => Promise<void>;
  onSyncEdge: () => Promise<void>;
  onInvokeLambda: () => Promise<void>;
  onBindWorkload: (
    featureName: string,
    workloadKind: 'lambda' | 'ecs',
    workloadName: string,
    thresholdPct: number,
    metricMode: 'flagguard_custom' | 'aws_native'
  ) => Promise<void>;
  onUnbindAlarm: (alarmName: string) => Promise<void>;
}

export function AwsTab({
  aws,
  flags,
  onDiscover,
  onSyncEdge,
  onInvokeLambda,
  onBindWorkload,
  onUnbindAlarm,
}: Props) {
  const [selectedFlag, setSelectedFlag] = useState(flags[0]?.name || 'new_checkout_v2');
  const [selectedWorkload, setSelectedWorkload] = useState(
    aws.discoveredWorkloads[0]?.name || 'flagshop-checkout-prod'
  );
  const [thresholdPct, setThresholdPct] = useState(5);
  const [metricMode, setMetricMode] = useState<'flagguard_custom' | 'aws_native'>('flagguard_custom');
  const [busy, setBusy] = useState<string | null>(null);

  if (!aws.enabled) {
    return (
      <div className="rounded-[28px] bg-[#f5f5f7] p-10 text-center">
        <h2 className="font-display text-[28px] font-semibold text-[#1d1d1f]">AWS Native Control Plane</h2>
        <p className="mx-auto mt-2 max-w-xl text-[15px] text-[#707070]">
          Running in local Docker mode without AWS credentials. Deploy with{' '}
          <code className="text-[#1d1d1f]">deploy/aws/provision-aws-native.ps1</code> or attach an IAM role with{' '}
          <code className="text-[#1d1d1f]">FLAGGUARD_DYNAMODB_TABLE</code> to enable DynamoDB Edge Sync, Lambda/ECS Discovery, CloudWatch Alarms, and SNS Rollbacks.
        </p>
      </div>
    );
  }

  async function handleBind(e: React.FormEvent) {
    e.preventDefault();
    const wl = aws.discoveredWorkloads.find((w) => w.name === selectedWorkload) || aws.discoveredWorkloads[0];
    if (!wl) return;
    setBusy('bind');
    await onBindWorkload(selectedFlag, wl.kind, wl.name, thresholdPct, metricMode);
    setBusy(null);
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <span className="text-[12px] font-medium text-[#0066cc]">AWS Native · {aws.region}</span>
          <h2 className="font-display mt-1 text-[32px] font-semibold leading-[1.15] tracking-[0.004em] text-[#1d1d1f]">
            AWS Control Plane &amp; Edge Cache
          </h2>
          <p className="mt-1.5 text-[17px] text-[#707070]">
            Sync Flagsmith flags to DynamoDB, discover Lambda/ECS workloads, and provision CloudWatch → SNS auto-rollbacks.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            onClick={async () => {
              setBusy('discover');
              await onDiscover();
              setBusy(null);
            }}
            disabled={busy === 'discover'}
            className="rounded-[980px] border border-[#1d1d1f]/80 px-4 py-2 text-[14px] text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
          >
            {busy === 'discover' ? 'Scanning...' : 'Scan AWS Workloads'}
          </button>
          <button
            onClick={async () => {
              setBusy('sync');
              await onSyncEdge();
              setBusy(null);
            }}
            disabled={busy === 'sync'}
            className="rounded-[980px] bg-[#0071e3] px-4 py-2 text-[14px] text-white transition hover:bg-[#0077ed]"
          >
            {busy === 'sync' ? 'Syncing...' : 'Sync DynamoDB Edge'}
          </button>
        </div>
      </div>

      {/* 4 AWS Service Cards */}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[28px] bg-[#f5f5f7] p-6">
          <div className="text-[13px] text-[#707070]">DynamoDB Edge Cache</div>
          <div className="font-display numr mt-2 text-[28px] font-semibold text-[#1d1d1f]">
            {aws.edgeSyncedCount} flags
          </div>
          <div className="mt-1.5 text-[12px] text-[#707070]">
            Table: <code className="text-[#1d1d1f]">{aws.dynamoTable}</code>
          </div>
          <div className="numr mt-1 text-[12px] text-[#707070]">
            {aws.lastEdgeSyncAt ? `Synced ${new Date(aws.lastEdgeSyncAt).toLocaleTimeString()}` : 'Pending sync'}
          </div>
        </div>

        <div className="rounded-[28px] bg-[#f5f5f7] p-6">
          <div className="text-[13px] text-[#707070]">Lambda Edge Read Latency</div>
          <div className="font-display numr mt-2 text-[28px] font-semibold text-[#1d1d1f]">
            {aws.lastLambdaReadMs !== null ? `${aws.lastLambdaReadMs} ms` : '—'}
          </div>
          <div className="mt-1.5 text-[12px] text-[#707070]">
            Source: <code className="text-[#1d1d1f]">{aws.lastLambdaSource || 'dynamodb-edge-cache'}</code>
          </div>
          {aws.lambdaUrl && (
            <button
              onClick={async () => {
                setBusy('invoke');
                await onInvokeLambda();
                setBusy(null);
              }}
              className="mt-2 text-[12px] text-[#0066cc] hover:underline"
            >
              {busy === 'invoke' ? 'Invoking...' : 'Invoke Lambda burst ›'}
            </button>
          )}
        </div>

        <div className="rounded-[28px] bg-[#f5f5f7] p-6">
          <div className="text-[13px] text-[#707070]">Discovered Workloads</div>
          <div className="font-display numr mt-2 text-[28px] font-semibold text-[#1d1d1f]">
            {aws.discoveredWorkloads.length}
          </div>
          <div className="mt-1.5 text-[12px] text-[#707070]">Lambda &amp; ECS in {aws.region}</div>
        </div>

        <div className="rounded-[28px] bg-[#f5f5f7] p-6">
          <div className="text-[13px] text-[#707070]">CloudWatch → SNS Alarms</div>
          <div className="font-display numr mt-2 text-[28px] font-semibold text-[#1d1d1f]">
            {aws.bindings.length}
          </div>
          <div className="mt-1.5 truncate text-[12px] text-[#707070]">
            Bus: <code className="text-[#1d1d1f]">{aws.eventBusName}</code>
          </div>
        </div>
      </div>

      {/* Bind Flag to AWS Workload -> Auto-Provision CloudWatch Alarm + SNS */}
      <form onSubmit={handleBind} className="rounded-[28px] bg-[#f5f5f7] p-7">
        <h3 className="font-display text-[21px] font-semibold text-[#1d1d1f]">
          Bind Flagsmith Flag to AWS Workload
        </h3>
        <p className="mt-1 text-[14px] text-[#707070]">
          Automatically provisions a CloudWatch Alarm wired to SNS topic{' '}
          <code className="text-[#1d1d1f]">flagguard-rollbacks</code> for instant serverless rollback.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-5 sm:items-end">
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">Flagsmith Flag</span>
            <select
              value={selectedFlag}
              onChange={(e) => setSelectedFlag(e.target.value)}
              className="w-full rounded-[10px] border border-[#d6d6d6] bg-white px-3.5 py-2.5 text-[14px] text-[#1d1d1f]"
            >
              {flags.map((f) => (
                <option key={f.featureId} value={f.name}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">AWS Workload</span>
            <select
              value={selectedWorkload}
              onChange={(e) => setSelectedWorkload(e.target.value)}
              className="w-full rounded-[10px] border border-[#d6d6d6] bg-white px-3.5 py-2.5 text-[14px] text-[#1d1d1f]"
            >
              {aws.discoveredWorkloads.map((w) => (
                <option key={w.arn} value={w.name}>
                  [{w.kind.toUpperCase()}] {w.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">CloudWatch Metric</span>
            <select
              value={metricMode}
              onChange={(e) => setMetricMode(e.target.value as 'flagguard_custom' | 'aws_native')}
              className="w-full rounded-[10px] border border-[#d6d6d6] bg-white px-3.5 py-2.5 text-[14px] text-[#1d1d1f]"
            >
              <option value="flagguard_custom">FlagGuard/Workloads (10s)</option>
              <option value="aws_native">AWS/Lambda Errors (60s)</option>
            </select>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[#474747]">
              {metricMode === 'aws_native' ? 'Error Count Threshold' : 'Error Rate (%)'}
            </span>
            <input
              type="number"
              min="1"
              max="100"
              value={thresholdPct}
              onChange={(e) => setThresholdPct(Number(e.target.value))}
              className="numr w-full rounded-[10px] border border-[#d6d6d6] bg-white px-3.5 py-2.5 text-[14px] text-[#1d1d1f]"
            />
          </label>

          <button
            type="submit"
            disabled={busy === 'bind' || aws.discoveredWorkloads.length === 0}
            className="rounded-[980px] bg-[#0071e3] px-5 py-2.5 text-[14px] text-white transition hover:bg-[#0077ed] disabled:opacity-50"
          >
            {busy === 'bind' ? 'Provisioning...' : 'Provision Alarm'}
          </button>
        </div>
      </form>

      {/* Active CloudWatch Alarms + Discovered Resources */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-[28px] bg-[#f5f5f7] p-7">
          <h3 className="font-display mb-4 text-[21px] font-semibold text-[#1d1d1f]">
            Provisioned CloudWatch Alarms
          </h3>
          {aws.bindings.length === 0 ? (
            <div className="rounded-[20px] bg-white p-5 text-[14px] text-[#707070]">
              No CloudWatch alarms bound yet. Use the form above to attach a Flagsmith flag to an AWS workload.
            </div>
          ) : (
            <div className="space-y-3">
              {aws.bindings.map((b) => (
                <div key={b.id} className="flex items-center justify-between gap-3 rounded-[20px] bg-white p-5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold text-[#1d1d1f]">{b.alarmName}</span>
                      <span
                        className={`rounded-[36px] px-2.5 py-0.5 text-[11px] font-medium ${
                          b.alarmState === 'ALARM' ? 'bg-[#b64400]/15 text-[#b64400]' : 'bg-[#f5f5f7] text-[#1d1d1f]'
                        }`}
                      >
                        {b.alarmState}
                      </span>
                    </div>
                    <div className="numr mt-1 text-[12px] text-[#707070]">
                      Flag: <code className="text-[#1d1d1f]">{b.featureName}</code> → {b.workloadKind.toUpperCase()}{' '}
                      <code className="text-[#1d1d1f]">{b.workloadName}</code> (&gt;{b.thresholdPct}
                      {b.metricMode === 'aws_native' ? ' errs' : '%'})
                    </div>
                  </div>
                  <button
                    onClick={() => onUnbindAlarm(b.alarmName)}
                    className="rounded-full bg-[#f5f5f7] p-2 text-[#707070] hover:text-[#b64400]"
                    title="Delete CloudWatch alarm"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-[28px] bg-[#f5f5f7] p-7">
          <h3 className="font-display mb-4 text-[21px] font-semibold text-[#1d1d1f]">
            Discovered AWS Resources
          </h3>
          {aws.discoveredWorkloads.length === 0 ? (
            <div className="rounded-[20px] bg-white p-5 text-[14px] text-[#707070]">
              Click <strong>Scan AWS Workloads</strong> to discover Lambdas and ECS services in {aws.region}.
            </div>
          ) : (
            <div className="space-y-3">
              {aws.discoveredWorkloads.map((w) => (
                <div key={w.arn} className="rounded-[20px] bg-white p-5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold text-[#1d1d1f]">{w.name}</span>
                    <span className="rounded-[36px] bg-[#f5f5f7] px-2.5 py-0.5 text-[11px] font-medium uppercase text-[#474747]">
                      {w.kind} · {w.runtimeOrStatus}
                    </span>
                  </div>
                  {w.functionUrl && (
                    <a
                      href={w.functionUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1.5 block truncate text-[12px] text-[#0066cc] hover:underline"
                    >
                      {w.functionUrl} ›
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
