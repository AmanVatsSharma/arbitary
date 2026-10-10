import type { InstrumentInfo } from '@arb-monitor/shared-types';
import { REFERENCE_PRICE_MAX_AGE_MS } from './reference-price';

/** The same 10 s rule the server applies before it will price an order. */
export const INSTRUMENT_MAX_AGE_MS = REFERENCE_PRICE_MAX_AGE_MS;

/** The app's own symbol form for a USDT pair (ETHUSDT). */
export const isUsdtSymbol = (s: string): boolean => /^[A-Z0-9]{2,15}USDT$/.test(s);

/**
 * A price with the digits that matter: two decimals from $1,000 up, otherwise five significant digits
 * (109.98, 0.6885, 0.00001234), trailing zeros trimmed but never fewer than two decimals. A dash for anything unusable.
 */
export function fmtInstrumentPrice(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return '-';
  if (v >= 1000) return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const decimals = Math.min(12, Math.max(2, 4 - Math.floor(Math.log10(v))));
  const [whole, fraction = ''] = v.toFixed(decimals).split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return `${whole}.${trimmed.length < 2 ? trimmed.padEnd(2, '0') : trimmed}`;
}

/** A spread in basis points: two decimals under 10, one above, a dash when unknown. */
export function fmtBps(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '-';
  return `${v < 10 ? v.toFixed(2) : v.toFixed(1)} bps`;
}

/**
 * The price an order would cross: ask for a buy, bid for a sell. Null when there is no price or it is older than
 * the 10 s rule. `sincePollMs` is how long ago this data was fetched: the server reports the age when it answered,
 * so the time since then must be added or an old price could look fresh between polls.
 */
export function instrumentPrice(
  info: InstrumentInfo | null,
  side: 'buy' | 'sell',
  sincePollMs = 0,
): { price: number; ageMs: number } | null {
  if (!info || info.ageMs === null) return null;
  const ageMs = info.ageMs + Math.max(0, sincePollMs);
  if (ageMs > INSTRUMENT_MAX_AGE_MS) return null;
  const price = side === 'buy' ? info.ask : info.bid;
  if (price === null || !Number.isFinite(price) || price <= 0) return null;
  return { price, ageMs };
}

/** Spread and volume for the ticket's thin-market advice; undefined when the instrument is not loaded. */
export function instrumentLiquidity(info: InstrumentInfo | null): { spreadBps: number | null; volume24hUsd: number | null } | undefined {
  return info ? { spreadBps: info.spreadBps, volume24hUsd: info.volume24hUsd } : undefined;
}
