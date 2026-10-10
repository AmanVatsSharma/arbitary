import type { ExchangeType } from './shared-types';

/** One tradable USDT spot instrument with its latest top-of-book snapshot (public data, no keys). */
export interface InstrumentInfo {
  exchange: ExchangeType;
  /** The app's own form, for example ETHUSDT (KuCoin and OKX write ETH-USDT; that mapping stays server-side). */
  symbol: string;
  base: string;
  quote: 'USDT';
  bid: number | null;
  ask: number | null;
  /** Gap between ask and bid in basis points of the mid price; null when either side is unknown. */
  spreadBps: number | null;
  /** 24h traded value in USDT; null until the first volume refresh. */
  volume24hUsd: number | null;
  /** Milliseconds since the price was received; null when there is none. */
  ageMs: number | null;
}

/** Health of one exchange's catalog and price refresh, for the UI's "prices delayed" notice. */
export interface InstrumentFeedStatus {
  exchange: ExchangeType;
  catalogSize: number;
  lastCatalogAt: string | null;
  lastPriceAt: string | null;
  lastError: string | null;
}
