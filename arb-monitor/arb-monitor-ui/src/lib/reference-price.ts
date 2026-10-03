import type { ExchangeQuote } from '@arb-monitor/shared-types';

/** Mirrors the backend's FEED_STALE_AFTER_MS default: older quotes are not used to estimate order value. */
export const REFERENCE_PRICE_MAX_AGE_MS = 10_000;

/**
 * The live Binance price an order would most plausibly cross: best ask for a buy, best bid for a
 * sell. Returns null when there is no Binance quote, it is stale, or the price is not usable, so
 * callers never show an estimate built on a guess.
 */
export function binanceReferencePrice(
  quotes: readonly ExchangeQuote[],
  side: 'buy' | 'sell',
  now: number = Date.now(),
): { price: number; ageMs: number } | null {
  const q = quotes.find((x) => x.exchange === 'binance');
  if (!q) return null;
  const price = side === 'buy' ? q.ask : q.bid;
  const ageMs = now - q.receivedAt;
  if (!Number.isFinite(price) || price <= 0 || ageMs > REFERENCE_PRICE_MAX_AGE_MS) return null;
  return { price, ageMs };
}
