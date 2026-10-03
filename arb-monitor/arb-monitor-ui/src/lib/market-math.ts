import type { ExchangeQuote } from '@arb-monitor/shared-types';

/** Quotes older than this are shown as stale and excluded from every derived figure. */
export const QUOTE_STALE_AFTER_MS = 6_000;

export const isFresh = (q: ExchangeQuote, now: number): boolean =>
  now - q.receivedAt <= QUOTE_STALE_AFTER_MS && q.bid > 0 && q.ask > 0;

export const freshQuotes = (quotes: readonly ExchangeQuote[], now: number): ExchangeQuote[] =>
  quotes.filter((q) => isFresh(q, now));

/** Highest bid and lowest ask across the given (already fresh) quotes. */
export function bestBidAsk(fresh: readonly ExchangeQuote[]): { bestBid: number | null; bestAsk: number | null } {
  if (fresh.length === 0) return { bestBid: null, bestAsk: null };
  return {
    bestBid: Math.max(...fresh.map((q) => q.bid)),
    bestAsk: Math.min(...fresh.map((q) => q.ask)),
  };
}

/** Reference mid price: Binance's mid when present, otherwise the mean of the other mids. */
export function referenceMid(fresh: readonly ExchangeQuote[]): number | null {
  const binance = fresh.find((q) => q.exchange === 'binance');
  if (binance) return (binance.bid + binance.ask) / 2;
  if (fresh.length === 0) return null;
  return fresh.reduce((sum, q) => sum + (q.bid + q.ask) / 2, 0) / fresh.length;
}
