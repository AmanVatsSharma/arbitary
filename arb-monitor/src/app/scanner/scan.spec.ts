import type { ExchangeType } from '@arb-monitor/shared-types';
import { scanQuotes, type ScanOptions, type ScanQuote } from './scan';

const FEES: Record<ExchangeType, number> = { binance: 10, okx: 10, kucoin: 10, mexc: 5, bitget: 10 };
const OPTS: ScanOptions = { feeBps: FEES, maxAgeMs: 10_000, minVolumeUsd: 250_000, maxGrossBps: 300, maxSpreadBps: 50 };

const q = (exchange: ExchangeType, bid: number, ask: number, over: Partial<ScanQuote> = {}): ScanQuote => ({
  exchange, symbol: 'XYZUSDT', base: 'XYZ', bid, ask, volume24hUsd: 5_000_000, ageMs: 800, ...over,
});

describe('scanQuotes: the best way to buy and sell one symbol', () => {
  // kucoin has the lowest ask (99.95), mexc the highest bid (100.50)
  const quotes = [q('binance', 99.9, 100.0), q('okx', 100.1, 100.2), q('mexc', 100.5, 100.6), q('kucoin', 99.8, 99.95)];
  const r = scanQuotes(quotes, OPTS);

  it('buys at the lowest ask and sells at the highest bid', () => {
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ symbol: 'XYZUSDT', base: 'XYZ', buyExchange: 'kucoin', sellExchange: 'mexc', buyAsk: 99.95, sellBid: 100.5 });
  });

  it('computes the gross gap from the prices, and the net gap after the taker fee on each leg', () => {
    // gross = 0.55 / 99.95 = 55.03 bps; net = (100.50 * (1 - 0.0005) - 99.95 * (1 + 0.0010)) / 99.95 = 40.00 bps
    expect(r.items[0].grossBps).toBeCloseTo(55.0275, 3);
    expect(r.items[0].netBps).toBeCloseTo(40.0, 6);
    expect(r.items[0].feeBps).toBe(15);
  });

  it('is clean when nothing is wrong with it, and counts it as profitable', () => {
    expect(r.items[0].flags).toEqual([]);
    expect(r.symbolsScanned).toBe(1);
    expect(r.profitableNow).toBe(1);
  });

  it('reports the age of the older price and the volumes of both legs', () => {
    const old = scanQuotes([q('kucoin', 99.8, 99.95, { ageMs: 4000 }), q('mexc', 100.5, 100.6, { ageMs: 900, volume24hUsd: 777_000 })], OPTS);
    expect(old.items[0].worstAgeMs).toBe(4000);
    expect(old.items[0].buyVolume24hUsd).toBe(5_000_000);
    expect(old.items[0].sellVolume24hUsd).toBe(777_000);
  });
});

describe('scanQuotes: which quotes count', () => {
  it('needs two exchanges: one venue alone is not an opportunity and is not counted as scanned', () => {
    const r = scanQuotes([q('binance', 100, 100.1)], OPTS);
    expect(r.items).toEqual([]);
    expect(r.symbolsScanned).toBe(0);
  });

  it('never buys and sells on the same exchange, even when it has the best bid and the best ask', () => {
    // binance has the best bid (100.4) and the best ask (100.5); okx has a worse ask (100.6) and a worse bid (99.0)
    const r = scanQuotes([q('binance', 100.4, 100.5), q('okx', 99.0, 100.6)], OPTS);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].buyExchange).not.toBe(r.items[0].sellExchange);
    // the better of the two directed pairs: buy okx 100.6, sell binance 100.4 (-0.2) beats buy binance 100.5, sell okx 99.0 (-1.5)
    expect(r.items[0]).toMatchObject({ buyExchange: 'okx', sellExchange: 'binance' });
  });

  it('ignores a quote older than the limit', () => {
    const r = scanQuotes([q('kucoin', 99.8, 99.95), q('mexc', 100.5, 100.6, { ageMs: 10_001 })], OPTS);
    expect(r.items).toEqual([]);
  });

  it('ignores quotes that are not a sane book: crossed, zero, negative or not a number', () => {
    const bad = [q('okx', 101, 100), q('binance', 0, 100), q('kucoin', -1, 100), q('mexc', NaN, 100)];
    expect(scanQuotes([...bad, q('binance', 99.9, 100.0)], OPTS).items).toEqual([]);
  });

  it('scans each symbol on its own', () => {
    const quotes = [
      q('binance', 99.9, 100.0), q('mexc', 100.5, 100.6),
      q('binance', 10, 10.01, { symbol: 'ABCUSDT', base: 'ABC' }), q('okx', 10.02, 10.03, { symbol: 'ABCUSDT', base: 'ABC' }),
    ];
    const r = scanQuotes(quotes, OPTS);
    expect(r.symbolsScanned).toBe(2);
    expect(r.items.map((i) => i.symbol).sort()).toEqual(['ABCUSDT', 'XYZUSDT']);
  });

  it('ranks by net gap, best first', () => {
    const quotes = [
      q('binance', 99.9, 100.0), q('mexc', 100.5, 100.6),
      q('binance', 10, 10.01, { symbol: 'ABCUSDT', base: 'ABC' }), q('okx', 10.5, 10.6, { symbol: 'ABCUSDT', base: 'ABC' }),
    ];
    const r = scanQuotes(quotes, OPTS);
    expect(r.items[0].symbol).toBe('ABCUSDT');
    expect(r.items[0].netBps).toBeGreaterThan(r.items[1].netBps);
  });
});

describe('scanQuotes: flags (shown, never silently dropped)', () => {
  it('flags a gap above the sanity limit as suspicious: 10 against 20 is not an arbitrage, it is two different assets', () => {
    const r = scanQuotes([q('binance', 9.9, 10.0), q('okx', 20.0, 20.1)], OPTS);
    expect(r.items[0].flags).toContain('suspicious_gap');
    expect(r.profitableNow).toBe(0); // a flagged row is not counted as profitable
  });

  it('flags thin volume on either leg, and unknown volume separately', () => {
    const thin = scanQuotes([q('kucoin', 99.8, 99.95), q('mexc', 100.5, 100.6, { volume24hUsd: 50_000 })], OPTS);
    expect(thin.items[0].flags).toEqual(['thin']);
    const unknown = scanQuotes([q('kucoin', 99.8, 99.95), q('mexc', 100.5, 100.6, { volume24hUsd: null })], OPTS);
    expect(unknown.items[0].flags).toEqual(['volume_unknown']);
  });

  it('flags a venue whose own bid-ask gap is wide', () => {
    // mexc quotes 100.5 / 101.5: about 99 bps wide
    const r = scanQuotes([q('kucoin', 99.8, 99.95), q('mexc', 100.5, 101.5)], OPTS);
    expect(r.items[0].flags).toContain('wide_spread');
  });

  it('leaves a profitable, clean gap unflagged and counts only that one as profitable now', () => {
    const r = scanQuotes([q('kucoin', 99.8, 99.95), q('mexc', 100.5, 100.6), q('okx', 20, 20.1, { symbol: 'BADUSDT', base: 'BAD' }), q('binance', 40, 40.1, { symbol: 'BADUSDT', base: 'BAD' })], OPTS);
    expect(r.profitableNow).toBe(1);
  });
});

describe('scanQuotes: costs decide', () => {
  it('shows a negative net gap when the fees are bigger than the gap (the BTC case)', () => {
    // 83,026.16 ask vs 83,030.54 bid: gross 0.53 bps, fees 15 bps
    const r = scanQuotes([q('binance', 83026.15, 83026.16, { symbol: 'BTCUSDT', base: 'BTC' }), q('mexc', 83030.54, 83030.55, { symbol: 'BTCUSDT', base: 'BTC' })], OPTS);
    expect(r.items[0].grossBps).toBeCloseTo(0.5275, 3);
    expect(r.items[0].netBps).toBeLessThan(-14);
    expect(r.profitableNow).toBe(0);
  });

  it('uses the fee of each exchange: zero fees make the gross gap the net gap', () => {
    const free = { ...OPTS, feeBps: { binance: 0, okx: 0, kucoin: 0, mexc: 0, bitget: 0 } };
    const r = scanQuotes([q('kucoin', 99.8, 99.95), q('mexc', 100.5, 100.6)], free);
    expect(r.items[0].netBps).toBeCloseTo(r.items[0].grossBps, 9);
  });
});
