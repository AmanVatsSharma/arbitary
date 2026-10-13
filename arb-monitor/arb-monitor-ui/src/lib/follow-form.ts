import type { ExchangeType, FollowParams } from '@arb-monitor/shared-types';

/** The same ranges the backend accepts, so the form never sends a request that would be rejected. */
export const FOLLOW_LIMITS = {
  thresholdBps: { min: 0.2, max: 50 },
  triggerWindowMs: { min: 50, max: 5000 },
  latencyMs: { min: 0, max: 2000 },
  holdMs: { min: 50, max: 30_000 },
  feeBpsPerSide: { min: 0, max: 50 },
  windowSec: { min: 60, max: 3600 },
} as const;

/** The venue's standard taker fee per side in basis points (matches the backend defaults). */
export const DEFAULT_FEE_BPS: Record<ExchangeType, number> = { binance: 10, okx: 10, kucoin: 10, mexc: 5, bitget: 10 };

/** A number from a text field, pulled into range; null when it is not a usable number. */
export function clampField(raw: string, limit: { min: number; max: number }): number | null {
  if (raw.trim() === '') return null;
  const v = Number(raw);
  if (!Number.isFinite(v)) return null;
  return Math.min(limit.max, Math.max(limit.min, v));
}

export function defaultFollowParams(leader: ExchangeType, follower: ExchangeType): FollowParams {
  const f: ExchangeType = leader === follower ? (leader === 'okx' ? 'binance' : 'okx') : follower;
  return {
    leader,
    follower: f,
    thresholdBps: 1,
    triggerWindowMs: 500,
    latencyMs: 50,
    holdMs: 1000,
    feeBpsPerSide: DEFAULT_FEE_BPS[f],
    windowSec: 900,
  };
}

export function sameParams(a: FollowParams, b: FollowParams): boolean {
  return (Object.keys(a) as Array<keyof FollowParams>).every((k) => a[k] === b[k]);
}
