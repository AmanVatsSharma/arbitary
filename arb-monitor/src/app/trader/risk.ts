import type { TraderTrade, TradeStatus } from '@arb-monitor/shared-types';

/** This many failed attempts in a row stop the trader: something is wrong that the next attempt will not fix. */
export const MAX_CONSECUTIVE_ERRORS = 3;

export const utcDayStart = (now: number): number => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

type Row = Pick<TraderTrade, 'at' | 'mode' | 'realizedProfitUsd'>;

/** Result of one mode since a time; an unknown result counts as zero (it is reported, not guessed). */
export const sumProfit = (trades: readonly Row[], since: number, mode: 'dry_run' | 'live'): number =>
  trades.filter((t) => t.mode === mode && t.at >= since).reduce((a, t) => a + (t.realizedProfitUsd ?? 0), 0);

export const countSince = (trades: readonly Row[], since: number, mode: 'dry_run' | 'live'): number =>
  trades.filter((t) => t.mode === mode && t.at >= since).length;

/**
 * Whether the trader must stop itself after a trade, and why (null: carry on). `recent` is the statuses newest first,
 * including this one. A live trade that leaves a real position, repeated failures, and the day's loss limit all stop it;
 * a dry run sends nothing, so it has nothing to protect and never halts. Pure.
 */
export function haltReason(args: {
  status: TradeStatus;
  recent: readonly TradeStatus[];
  realizedTodayUsd: number;
  maxDailyLossUsd: number;
  mode: 'dry_run' | 'live';
}): string | null {
  if (args.mode !== 'live') return null;
  if (args.status === 'exposed') {
    return 'A trade left a position that is not flat. Check the exchanges (open orders and balances), then switch the trader on again.';
  }
  const run = args.recent.slice(0, MAX_CONSECUTIVE_ERRORS);
  if (run.length === MAX_CONSECUTIVE_ERRORS && run.every((s) => s === 'error')) {
    return 'Three attempts in a row failed. Look at the trade list for the reason, fix it, then switch the trader on again.';
  }
  if (args.realizedTodayUsd <= -args.maxDailyLossUsd) {
    return `The loss limit for today was reached (${args.maxDailyLossUsd.toFixed(2)} USDT).`;
  }
  return null;
}
