import type { ScanOpportunity } from '@arb-monitor/shared-types';
import { filterOpportunities, sortOpportunities, type TableFilter } from './opportunity-table';

const o = (over: Partial<ScanOpportunity>): ScanOpportunity => ({
  symbol: 'XYZUSDT', base: 'XYZ', buyExchange: 'kucoin', sellExchange: 'mexc', buyAsk: 100, sellBid: 100.5, grossBps: 50, netBps: 35, feeBps: 15,
  buyVolume24hUsd: 5_000_000, sellVolume24hUsd: 5_000_000, worstAgeMs: 1000, flags: [], ...over,
});

const ITEMS = [
  o({ symbol: 'XYZUSDT', base: 'XYZ', netBps: 35, grossBps: 50, worstAgeMs: 2000 }),
  o({ symbol: 'GMTUSDT', base: 'GMT', buyExchange: 'binance', sellExchange: 'kucoin', netBps: 13, grossBps: 28, buyVolume24hUsd: 850_000, sellVolume24hUsd: 3_000_000, worstAgeMs: 500, sizing: { qty: 1, notionalUsd: 129, netProfitUsd: 0.1, avgBuy: 1, avgSell: 1, at: 1, cappedByLimit: false } }),
  o({ symbol: 'PYRUSDT', base: 'PYR', buyExchange: 'mexc', sellExchange: 'okx', netBps: 6000, grossBps: 6015, flags: ['suspicious_gap', 'thin'], buyVolume24hUsd: 50_000, worstAgeMs: 3000 }),
  o({ symbol: 'BTCUSDT', base: 'BTC', buyExchange: 'okx', sellExchange: 'binance', netBps: -12, grossBps: 3, buyVolume24hUsd: null, worstAgeMs: 800 }),
];

const F: TableFilter = { query: '', exchanges: [], minNetBps: -Infinity, minVolumeUsd: 0, includeFlagged: false };
const syms = (r: ScanOpportunity[]) => r.map((i) => i.symbol);

describe('filterOpportunities', () => {
  it('hides flagged rows unless asked', () => {
    expect(syms(filterOpportunities(ITEMS, F))).toEqual(['XYZUSDT', 'GMTUSDT', 'BTCUSDT']);
    expect(syms(filterOpportunities(ITEMS, { ...F, includeFlagged: true }))).toContain('PYRUSDT');
  });

  it('searches the symbol or the coin name, ignoring case and spaces', () => {
    expect(syms(filterOpportunities(ITEMS, { ...F, query: ' gm ' }))).toEqual(['GMTUSDT']);
    expect(syms(filterOpportunities(ITEMS, { ...F, query: 'btc' }))).toEqual(['BTCUSDT']);
    expect(filterOpportunities(ITEMS, { ...F, query: 'zzz' })).toEqual([]);
  });

  it('keeps a row only when BOTH its exchanges are among the selected ones (none selected means all)', () => {
    expect(syms(filterOpportunities(ITEMS, { ...F, exchanges: ['kucoin', 'mexc'] }))).toEqual(['XYZUSDT']);
    expect(syms(filterOpportunities(ITEMS, { ...F, exchanges: ['binance', 'kucoin'] }))).toEqual(['GMTUSDT']);
    expect(syms(filterOpportunities(ITEMS, { ...F, exchanges: [] }))).toHaveLength(3);
  });

  it('applies the minimum gap after fees', () => {
    expect(syms(filterOpportunities(ITEMS, { ...F, minNetBps: 0 }))).toEqual(['XYZUSDT', 'GMTUSDT']);
    expect(syms(filterOpportunities(ITEMS, { ...F, minNetBps: 20 }))).toEqual(['XYZUSDT']);
  });

  it('applies the minimum 24h volume to the thinner leg, and an unknown volume does not pass a minimum', () => {
    expect(syms(filterOpportunities(ITEMS, { ...F, minVolumeUsd: 1_000_000 }))).toEqual(['XYZUSDT']);
    expect(syms(filterOpportunities(ITEMS, { ...F, minVolumeUsd: 500_000 }))).toEqual(['XYZUSDT', 'GMTUSDT']);
    expect(syms(filterOpportunities(ITEMS, { ...F, minVolumeUsd: 0 }))).toContain('BTCUSDT');
  });

  it('does not change the list it is given', () => {
    const copy = ITEMS.slice();
    filterOpportunities(ITEMS, { ...F, query: 'x' });
    expect(ITEMS).toEqual(copy);
  });
});

describe('sortOpportunities', () => {
  it('sorts by the gap after fees, best first by default', () => {
    expect(syms(sortOpportunities(ITEMS, 'net', 'desc'))).toEqual(['PYRUSDT', 'XYZUSDT', 'GMTUSDT', 'BTCUSDT']);
    expect(syms(sortOpportunities(ITEMS, 'net', 'asc'))).toEqual(['BTCUSDT', 'GMTUSDT', 'XYZUSDT', 'PYRUSDT']);
  });

  it('sorts by profit at size, with rows that have no size last whichever way', () => {
    expect(syms(sortOpportunities(ITEMS, 'profit', 'desc'))[0]).toBe('GMTUSDT');
    expect(syms(sortOpportunities(ITEMS, 'profit', 'asc'))[0]).toBe('GMTUSDT');
  });

  it('sorts by volume (the thinner leg), age and name, and puts an unknown volume last', () => {
    expect(syms(sortOpportunities(ITEMS, 'volume', 'desc')).slice(-1)).toEqual(['BTCUSDT']);
    expect(syms(sortOpportunities(ITEMS, 'age', 'asc'))[0]).toBe('GMTUSDT');
    expect(syms(sortOpportunities(ITEMS, 'symbol', 'asc'))).toEqual(['BTCUSDT', 'GMTUSDT', 'PYRUSDT', 'XYZUSDT']);
  });

  it('is stable for equal values and does not change the list it is given', () => {
    const same = [o({ symbol: 'A', netBps: 1 }), o({ symbol: 'B', netBps: 1 }), o({ symbol: 'C', netBps: 1 })];
    expect(syms(sortOpportunities(same, 'net', 'desc'))).toEqual(['A', 'B', 'C']);
    const copy = ITEMS.slice();
    sortOpportunities(ITEMS, 'net', 'desc');
    expect(ITEMS).toEqual(copy);
  });
});
