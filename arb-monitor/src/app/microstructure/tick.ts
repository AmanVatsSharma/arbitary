import type { ExchangeType } from '@arb-monitor/shared-types';

/** The exchanges the Lead-Lag analysis records live feeds from. Bitget trades and is scanned, but has no feed here. */
export const VENUES: readonly ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc'];

export const VENUE_LABEL: Record<ExchangeType, string> = {
  binance: 'Binance',
  okx: 'OKX',
  kucoin: 'KuCoin',
  mexc: 'MEXC',
  bitget: 'Bitget',
};

/** A best bid/ask update from one venue, stamped with OUR receive time (one clock for all venues). */
export interface Tick {
  venue: ExchangeType;
  /** Receive time, ms since the epoch (fractional: sub-millisecond, monotonic). */
  t: number;
  bid: number;
  ask: number;
  /** The exchange's own timestamp for the update (ms since the epoch), when its feed carries one. */
  exchangeTs?: number;
}

/** What a feed parser extracts from one message, before we stamp it. */
export interface ParsedQuote {
  bid: number;
  ask: number;
  exchangeTs?: number;
}

/** Wall-clock milliseconds with sub-ms resolution that never goes backwards (unlike Date.now()). */
export function nowMs(): number {
  return performance.timeOrigin + performance.now();
}

export const midOf = (bid: number, ask: number): number => (bid + ask) / 2;

/** Ticks of one venue in ascending time order, as parallel arrays. */
export interface TickSeries {
  t: Float64Array;
  bid: Float64Array;
  ask: Float64Array;
}

export const EMPTY_SERIES: TickSeries = {
  t: new Float64Array(0),
  bid: new Float64Array(0),
  ask: new Float64Array(0),
};
