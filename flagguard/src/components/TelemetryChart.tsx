'use client';

import React from 'react';
import type { FlagEvent, MetricSample } from '@/lib/types';

interface Props {
  samples: MetricSample[];
  events: FlagEvent[];
  maxErrorRatePct: number;
}

export function TelemetryChart({ samples, events, maxErrorRatePct }: Props) {
  const width = 880;
  const height = 250;
  const padL = 46;
  const padR = 52;
  const padT = 22;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (samples.length < 2) {
    return (
      <div className="flex h-[250px] items-center justify-center rounded-[28px] bg-[#f5f5f7] text-[17px] text-[#707070]">
        Collecting live telemetry from FlagShop...
      </div>
    );
  }

  const maxErr = Math.max(12, maxErrorRatePct * 2, ...samples.map((s) => s.errorRatePct));
  const maxLat = Math.max(500, ...samples.map((s) => s.p95LatencyMs));

  const xAt = (i: number) => padL + (i / Math.max(1, samples.length - 1)) * plotW;
  const yErr = (v: number) => padT + plotH - (Math.min(v, maxErr) / maxErr) * plotH;
  const yLat = (v: number) => padT + plotH - (Math.min(v, maxLat) / maxLat) * plotH;

  const errPath = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yErr(s.errorRatePct).toFixed(1)}`)
    .join(' ');

  const errArea = `${errPath} L ${xAt(samples.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${padL} ${(padT + plotH).toFixed(1)} Z`;

  const latPath = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yLat(s.p95LatencyMs).toFixed(1)}`)
    .join(' ');

  const thresholdY = yErr(maxErrorRatePct);

  const firstTs = new Date(samples[0].timestamp).getTime();
  const lastTs = new Date(samples[samples.length - 1].timestamp).getTime();
  const spanMs = Math.max(1000, lastTs - firstTs);

  const visibleMarkers = events
    .filter((e) => {
      const t = new Date(e.timestamp).getTime();
      return t >= firstTs && t <= lastTs;
    })
    .slice(0, 8);

  return (
    <div className="w-full">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#707070]">
        <div className="flex flex-wrap items-center gap-5">
          <span className="flex items-center gap-2 text-[#1d1d1f]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#b64400]" />
            5xx Error Rate (%)
          </span>
          <span className="flex items-center gap-2 text-[#1d1d1f]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#0071e3]" />
            P95 Latency (ms)
          </span>
          <span className="flex items-center gap-2">
            <span className="h-0.5 w-4 border-t border-dashed border-[#b64400]" />
            Rollback Threshold ({maxErrorRatePct}%)
          </span>
        </div>
        <span className="numr text-[12px] text-[#707070]">
          {samples.length} samples · {samples[samples.length - 1]?.source}
        </span>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="h-[250px] w-full">
        <defs>
          <linearGradient id="appleErrGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#b64400" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#b64400" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padT + plotH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#e8e8ed" strokeWidth="1" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#707070">
                {(maxErr * t).toFixed(0)}%
              </text>
              <text x={width - padR + 8} y={y + 4} textAnchor="start" fontSize="11" fill="#707070">
                {(maxLat * t).toFixed(0)}ms
              </text>
            </g>
          );
        })}

        <line
          x1={padL}
          y1={thresholdY}
          x2={width - padR}
          y2={thresholdY}
          stroke="#b64400"
          strokeOpacity="0.55"
          strokeWidth="1.2"
          strokeDasharray="4 4"
        />

        <path d={latPath} fill="none" stroke="#0071e3" strokeWidth="2.2" strokeLinecap="round" />
        <path d={errArea} fill="url(#appleErrGrad)" />
        <path d={errPath} fill="none" stroke="#b64400" strokeWidth="2.5" strokeLinecap="round" />

        {visibleMarkers.map((evt) => {
          const ratio = (new Date(evt.timestamp).getTime() - firstTs) / spanMs;
          const x = padL + Math.max(0, Math.min(1, ratio)) * plotW;
          const color =
            evt.type === 'AUTO_ROLLBACK'
              ? '#b64400'
              : evt.type === 'CANARY_STEP'
              ? '#0071e3'
              : '#474747';
          return (
            <g key={evt.id}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={padT + plotH}
                stroke={color}
                strokeOpacity="0.6"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
              <circle cx={x} cy={padT + 5} r="4" fill={color} />
            </g>
          );
        })}

        <text x={padL} y={height - 6} fontSize="11" fill="#707070">
          {new Date(firstTs).toLocaleTimeString()}
        </text>
        <text x={width - padR} y={height - 6} textAnchor="end" fontSize="11" fill="#707070">
          {new Date(lastTs).toLocaleTimeString()}
        </text>
      </svg>
    </div>
  );
}
