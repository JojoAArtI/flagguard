import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/security';
import { getState, saveState } from '@/lib/store';
import type { GuardRule } from '@/lib/types';

export const dynamic = 'force-dynamic';

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export async function POST(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const body = (await req.json()) as Partial<GuardRule>;
  if (!body.featureName || !/^[a-zA-Z0-9_-]{1,100}$/.test(body.featureName)) {
    return NextResponse.json({ error: 'Valid featureName is required' }, { status: 400 });
  }

  const targetVariant =
    typeof body.targetVariant === 'string' && body.targetVariant.trim()
      ? body.targetVariant.trim().slice(0, 100)
      : undefined;

  const maxErrorRatePct = clamp(Number(body.maxErrorRatePct ?? 5), 0, 100);
  const maxP95LatencyMs = clamp(Number(body.maxP95LatencyMs ?? 450), 10, 60000);
  const minSampleRequests = clamp(Math.round(Number(body.minSampleRequests ?? 5)), 1, 10000);
  const consecutiveBreachesRequired = clamp(Math.round(Number(body.consecutiveBreachesRequired ?? 2)), 1, 20);

  const state = getState();
  const existing = state.guardRules.find(
    (r) => (body.id && r.id === body.id) || r.featureName === body.featureName
  );

  if (existing) {
    existing.targetVariant = targetVariant;
    existing.maxErrorRatePct = maxErrorRatePct;
    existing.maxP95LatencyMs = maxP95LatencyMs;
    existing.minSampleRequests = minSampleRequests;
    existing.consecutiveBreachesRequired = consecutiveBreachesRequired;
    existing.enabled = body.enabled ?? existing.enabled;
    existing.autoRollback = body.autoRollback ?? existing.autoRollback;
    saveState();
    return NextResponse.json({ ok: true, rule: existing });
  }

  const created: GuardRule = {
    id: `rule-${Date.now()}`,
    featureName: body.featureName,
    targetVariant,
    maxErrorRatePct,
    maxP95LatencyMs,
    minSampleRequests,
    consecutiveBreachesRequired,
    enabled: body.enabled ?? true,
    autoRollback: body.autoRollback ?? true,
    currentBreachStreak: 0,
    lastTriggeredAt: null,
  };
  state.guardRules.push(created);
  saveState();
  return NextResponse.json({ ok: true, rule: created });
}

export async function DELETE(req: Request) {
  if (!(await isAuthenticatedRequest(req))) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }
  const state = getState();
  state.guardRules = state.guardRules.filter((r) => r.id !== id);
  saveState();
  return NextResponse.json({ ok: true });
}
