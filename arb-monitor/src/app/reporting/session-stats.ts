import type { SessionStats } from '@arb-monitor/shared-types';

export interface OrderCounts {
  placed: number;
  filled: number;
  cancelled: number;
  failed: number;
  firstAt: string | null;
}

/** Session stats from real data only: ledger counts + realised P&L history. Nothing is invented. */
export function buildSessionStats(
  counts: OrderCounts,
  history: Array<{ netPnl: number; timestamp: string }>,
  dayStart: Date,
): SessionStats {
  const since = dayStart.getTime();
  const pnl = history.reduce((sum, e) => sum + e.netPnl, 0);
  const dailyPnl = history
    .filter((e) => new Date(e.timestamp).getTime() >= since)
    .reduce((sum, e) => sum + e.netPnl, 0);
  return {
    startedAt: counts.firstAt,
    ordersPlaced: counts.placed,
    ordersFilled: counts.filled,
    ordersCancelled: counts.cancelled,
    ordersFailed: counts.failed,
    pnl,
    dailyPnl,
  };
}
