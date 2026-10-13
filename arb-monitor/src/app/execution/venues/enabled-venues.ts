import type { ExchangeType } from '@arb-monitor/shared-types';

export const ALL_VENUES: readonly ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc', 'bitget'];

/**
 * The exchanges allowed to place orders, from ENABLED_VENUES (comma list). Defaults to Binance only, so
 * deploying code for a new exchange enables nothing until the owner adds it here on purpose.
 */
export function parseEnabledVenues(raw: string | undefined): ExchangeType[] {
  const wanted = (raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const known = ALL_VENUES.filter((v) => wanted.includes(v));
  return known.length > 0 ? [...known] : ['binance'];
}
