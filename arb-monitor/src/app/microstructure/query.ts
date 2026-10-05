import type { ExchangeType, FollowParams } from '@arb-monitor/shared-types';
import { VENUES } from './tick';

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };
type Query = Record<string, unknown>;

function num(q: Query, name: string, def: number, min: number, max: number): Parsed<number> {
  const raw = q[name];
  if (raw === undefined || raw === '') return { ok: true, value: def };
  const v = Number(raw);
  if (!Number.isFinite(v)) return { ok: false, message: `${name} must be a number` };
  if (v < min || v > max) return { ok: false, message: `${name} must be between ${min} and ${max}` };
  return { ok: true, value: v };
}

function venue(q: Query, name: string, def: ExchangeType): Parsed<ExchangeType> {
  const raw = q[name];
  if (raw === undefined || raw === '') return { ok: true, value: def };
  const v = String(raw).toLowerCase();
  return (VENUES as readonly string[]).includes(v)
    ? { ok: true, value: v as ExchangeType }
    : { ok: false, message: `${name} must be one of ${VENUES.join(', ')}` };
}

/** Collects several parsed fields, failing with the first error. (`=== false` because the backend tsconfig is non-strict and truthiness does not narrow.) */
function all<T extends Record<string, Parsed<any>>>(fields: T): Parsed<{ [K in keyof T]: T[K] extends Parsed<infer U> ? U : never }> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(fields)) {
    if (p.ok === false) return p;
    out[k] = p.value;
  }
  return { ok: true, value: out as any };
}

/** Most time steps one overview may be computed over; finer than this costs too much CPU on a shared server. */
export const MAX_OVERVIEW_STEPS = 20_000;

export function parseOverviewQuery(q: Query) {
  const r = all({ windowSec: num(q, 'windowSec', 300, 30, 3600), binMs: num(q, 'binMs', 100, 25, 1000) });
  if (r.ok === false) return r;
  const steps = (r.value.windowSec * 1000) / r.value.binMs;
  if (steps > MAX_OVERVIEW_STEPS) {
    const minBin = Math.ceil((r.value.windowSec * 1000) / MAX_OVERVIEW_STEPS / 25) * 25;
    return { ok: false as const, message: `binMs is too fine for a ${r.value.windowSec} s window; use at least ${minBin} ms` };
  }
  return r;
}

export const parseSeriesQuery = (q: Query) =>
  all({ windowSec: num(q, 'windowSec', 60, 5, 3600), points: num(q, 'points', 600, 50, 1500) });

export function parseFollowQuery(q: Query, defaultFee: (venue: ExchangeType) => number): Parsed<FollowParams> {
  const leader = venue(q, 'leader', 'binance');
  const follower = venue(q, 'follower', 'okx');
  if (leader.ok === false) return leader;
  if (follower.ok === false) return follower;
  if (leader.value === follower.value) return { ok: false, message: 'leader and follower must be different venues' };
  const rest = all({
    thresholdBps: num(q, 'thresholdBps', 1.5, 0.2, 50),
    triggerWindowMs: num(q, 'triggerWindowMs', 500, 50, 5000),
    latencyMs: num(q, 'latencyMs', 50, 0, 2000),
    holdMs: num(q, 'holdMs', 1000, 50, 30_000),
    feeBpsPerSide: num(q, 'feeBpsPerSide', defaultFee(follower.value) ?? 10, 0, 50),
    windowSec: num(q, 'windowSec', 900, 60, 3600),
  });
  if (rest.ok === false) return rest;
  return { ok: true, value: { leader: leader.value, follower: follower.value, ...rest.value } };
}
