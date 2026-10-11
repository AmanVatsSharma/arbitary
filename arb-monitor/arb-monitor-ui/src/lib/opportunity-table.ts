import type { ExchangeType, ScanOpportunity } from '@arb-monitor/shared-types';

export type SortKey = 'net' | 'gross' | 'profit' | 'volume' | 'age' | 'symbol';
export type SortDir = 'asc' | 'desc';

export interface TableFilter {
  /** Matches the symbol or the coin name. */
  query: string;
  /** Rows whose BOTH exchanges are in this list are kept; empty means every exchange. */
  exchanges: ExchangeType[];
  minNetBps: number;
  /** The thinner leg's 24h volume (USDT) must reach this; an unknown volume does not pass a minimum above zero. */
  minVolumeUsd: number;
  includeFlagged: boolean;
}

/** The smaller 24h volume of the two legs; null when either is unknown. */
export const thinnerVolume = (o: ScanOpportunity): number | null =>
  o.buyVolume24hUsd === null || o.sellVolume24hUsd === null ? null : Math.min(o.buyVolume24hUsd, o.sellVolume24hUsd);

export function filterOpportunities(items: readonly ScanOpportunity[], f: TableFilter): ScanOpportunity[] {
  const q = f.query.trim().toUpperCase();
  return items.filter((o) => {
    if (!f.includeFlagged && o.flags.length > 0) return false;
    if (q && !o.symbol.includes(q) && !o.base.toUpperCase().includes(q)) return false;
    if (f.exchanges.length > 0 && !(f.exchanges.includes(o.buyExchange) && f.exchanges.includes(o.sellExchange))) return false;
    if (o.netBps < f.minNetBps) return false;
    if (f.minVolumeUsd > 0) {
      const v = thinnerVolume(o);
      if (v === null || v < f.minVolumeUsd) return false;
    }
    return true;
  });
}

const value = (o: ScanOpportunity, key: Exclude<SortKey, 'symbol'>): number | null => {
  switch (key) {
    case 'net':
      return o.netBps;
    case 'gross':
      return o.grossBps;
    case 'profit':
      return o.sizing ? o.sizing.netProfitUsd : null;
    case 'volume':
      return thinnerVolume(o);
    case 'age':
      return o.worstAgeMs;
  }
};

/** Sorted copy. A row with no value for the key (no size, unknown volume) goes last whichever way it is sorted; ties keep their order. */
export function sortOpportunities(items: readonly ScanOpportunity[], key: SortKey, dir: SortDir): ScanOpportunity[] {
  const sign = dir === 'asc' ? 1 : -1;
  return items
    .map((o, i) => ({ o, i }))
    .sort((a, b) => {
      if (key === 'symbol') return sign * a.o.symbol.localeCompare(b.o.symbol) || a.i - b.i;
      const x = value(a.o, key);
      const y = value(b.o, key);
      if (x === null && y === null) return a.i - b.i;
      if (x === null) return 1;
      if (y === null) return -1;
      return sign * (x - y) || a.i - b.i;
    })
    .map((r) => r.o);
}
