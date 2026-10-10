import type { ExchangeType } from '@arb-monitor/shared-types';

/** A tradable USDT spot symbol in the app's own form (ETHUSDT). */
export interface CatalogEntry {
  symbol: string;
  base: string;
}

export interface PriceRow {
  symbol: string;
  bid: number;
  ask: number;
  /** 24h traded value in USDT, present only when the same call returns it (KuCoin, OKX). */
  volume24hUsd?: number;
}

/** What the service needs from one exchange's public market-data endpoints. */
export interface InstrumentSource {
  readonly exchange: ExchangeType;
  fetchCatalog(): Promise<CatalogEntry[]>;
  fetchPrices(): Promise<PriceRow[]>;
  /** Only where the price call carries no volume (Binance, MEXC). */
  fetchVolumes?(): Promise<Map<string, number>>;
}

/** Bid-ask gap in basis points of the mid price; null for anything that is not a sane, uncrossed book. */
export function spreadBps(bid: number, ask: number): number | null {
  if (![bid, ask].every((n) => Number.isFinite(n) && n > 0) || ask < bid) return null;
  return ((ask - bid) / ((ask + bid) / 2)) * 10_000;
}
