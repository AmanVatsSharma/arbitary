import type { SkipReason, TraderMode, TraderSummaryRow, TradeStatus } from '@arb-monitor/shared-types';

export const modeLabel = (m: TraderMode): string => ({ off: 'Off', dry_run: 'Dry run', live: 'Live' })[m];

export const modeDescription = (m: TraderMode): string =>
  ({
    off: 'Nothing is being traded or recorded. The scanner still looks for gaps.',
    dry_run:
      'Holds itself to everything live is held to: both exchanges connected and enabled, the coins and USDT really on the accounts (and used up as it trades), and your order limits. It waits the order delay, re-reads the order books and records what the two market orders would have made, losses included. No order is sent, so nothing can be lost.',
    live: 'Sends real orders to your exchanges through the same guarded two-leg path as the Trade page: your order limits, balance checks and audit log all apply.',
  })[m];

const SKIPS: Record<SkipReason, string> = {
  exchange_not_allowed: 'One of the two exchanges is not in your allowed list',
  symbol_blocked: 'The pair is on your blocked list',
  symbol_not_allowed: 'The pair is not on your allowed list',
  cooldown: 'The same route traded recently and is waiting out the cooldown',
  rate_limit: 'The hourly trade limit was reached',
  daily_loss: 'The loss limit for today was reached',
  books_unavailable: 'The order books could not be read in time',
  below_min_net: 'After fees, at the size the books allow, the gap is below your minimum',
  below_min_profit: 'The profit at that size is below your minimum',
  not_enabled: 'An exchange cannot place orders (not connected, or orders are switched off)',
  not_fundable: 'An account cannot fund the trade (no USDT to buy with, or none of the coin to sell)',
  order_limit: 'Your order limits (per order or per day, set in Settings) leave no room for this trade',
  gap_already_traded: 'This gap was already traded; it must close and reopen first',
};

export const skipLabel = (r: SkipReason): string => SKIPS[r];

/** The reasons gaps were skipped, most common first, empty ones dropped: the answer to "why is it not trading?". */
export function skipLines(skipped: Partial<Record<SkipReason, number>>): Array<{ reason: SkipReason; count: number; label: string }> {
  return (Object.entries(skipped) as Array<[SkipReason, number]>)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => ({ reason, count, label: SKIPS[reason] }));
}

export const statusLabel = (s: TradeStatus): string =>
  ({
    simulated: 'Simulated',
    filled_both: 'Both legs filled',
    exposed_dust: 'Filled, tiny leftover',
    exposed: 'Position left over',
    none: 'Nothing filled',
    error: 'Failed',
  })[s];

export const statusTone = (s: TradeStatus): 'buy' | 'sell' | 'warn' | 'accent' | 'neutral' =>
  ({ simulated: 'accent', filled_both: 'buy', exposed_dust: 'warn', exposed: 'sell', none: 'neutral', error: 'sell' } as const)[s];

/** One mode's figures for the window: trades, result and win rate; zeros and no win rate when there were none. */
export function summarizeToday(
  rows: readonly TraderSummaryRow[],
  mode: 'dry_run' | 'live',
): { trades: number; profitUsd: number; winRatePct: number | null; avgLatencyMs: number | null } {
  const r = rows.find((x) => x.mode === mode);
  if (!r || r.trades === 0) return { trades: 0, profitUsd: 0, winRatePct: null, avgLatencyMs: null };
  return { trades: r.trades, profitUsd: r.profitUsd, winRatePct: (r.wins / r.trades) * 100, avgLatencyMs: r.avgLatencyMs };
}
