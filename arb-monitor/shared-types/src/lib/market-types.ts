import type { ExchangeType } from './shared-types';

/** The chart timeframes. Each exchange spells them differently; that mapping lives in the backend. */
export const CHART_INTERVALS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'] as const;
export type ChartInterval = (typeof CHART_INTERVALS)[number];

/** One candle: `t` is its open time in milliseconds (UTC), `v` is the traded volume in the base asset. */
export interface ChartCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** Public data is cached on the server; `stale` is true when an upstream failure meant an older copy was served. */
interface PublicData {
  exchange: ExchangeType;
  symbol: string;
  stale: boolean;
  /** When the server fetched this from the exchange (ms). */
  at: number;
}

/** Candles in ascending time order; the last one is still forming. */
export interface CandleSeries extends PublicData {
  interval: ChartInterval;
  candles: ChartCandle[];
}

/** `[price, quantity]`. */
export type DepthLevel = [number, number];

/** Order book: bids highest first, asks lowest first. */
export interface DepthSnapshot extends PublicData {
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export interface PublicTrade {
  id: string;
  /** Milliseconds, UTC. */
  t: number;
  price: number;
  qty: number;
  /** The taker's side: a `buy` lifted the ask, a `sell` hit the bid. */
  side: 'buy' | 'sell';
}

/** Recent public trades, newest first. */
export interface TradeTape extends PublicData {
  trades: PublicTrade[];
}
