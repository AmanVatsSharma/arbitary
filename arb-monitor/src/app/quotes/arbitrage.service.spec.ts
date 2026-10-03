import { ArbitrageService } from './arbitrage.service';
import type { ExchangeQuote, ExchangeType } from '@arb-monitor/shared-types';

function quote(
  exchange: ExchangeType,
  bid: number,
  ask: number,
  receivedAt = Date.now(),
): ExchangeQuote {
  return {
    exchange,
    symbol: 'BTCUSDT',
    bid,
    ask,
    last: bid,
    rttMs: 100,
    source: 'rest',
    receivedAt,
  };
}

describe('ArbitrageService', () => {
  const service = new ArbitrageService();

  it('computes gross and net spreads with taker fees on both legs', () => {
    // binance ask 100, kucoin bid 101 -> gross +1%; fees 0.10% each leg
    const result = service.compute(
      new Map([
        ['binance', quote('binance', 99.9, 100)],
        ['kucoin', quote('kucoin', 101, 101.1)],
      ]),
    );

    expect(result).toHaveLength(2); // both directions
    const arb = result.find(
      (o) => o.buyExchange === 'binance' && o.sellExchange === 'kucoin',
    )!;
    expect(arb.buyPrice).toBe(100);
    expect(arb.sellPrice).toBe(101);
    expect(arb.grossDiff).toBeCloseTo(1, 8);
    expect(arb.grossPct).toBeCloseTo(1, 6);
    // net = 101*0.999 - 100*1.001 = 100.899 - 100.1 = 0.799
    expect(arb.netDiff).toBeCloseTo(0.799, 2);
    expect(arb.netPct).toBeCloseTo(0.799, 2);
  });

  it('sorts opportunities best-net-first', () => {
    const result = service.compute(
      new Map([
        ['binance', quote('binance', 99.9, 100)],
        ['okx', quote('okx', 100.2, 100.3)],
        ['kucoin', quote('kucoin', 100.4, 100.5)],
      ]),
    );
    const nets = result.map((o) => o.netPct);
    const sorted = [...nets].sort((a, b) => b - a);
    expect(nets).toEqual(sorted);
  });

  it('excludes stale quotes from opportunity computation', () => {
    const stale = Date.now() - 60_000; // way beyond quoteStaleAfterMs
    const result = service.compute(
      new Map([
        ['binance', quote('binance', 99.9, 100)],
        ['kucoin', quote('kucoin', 101, 101.1, stale)],
      ]),
    );
    expect(result).toHaveLength(0);
  });

  it('excludes quotes with invalid sides', () => {
    const result = service.compute(
      new Map([
        ['binance', quote('binance', 99.9, 100)],
        ['mexc', quote('mexc', NaN, 101)],
      ]),
    );
    expect(result).toHaveLength(0);
  });

  it('produces one opportunity per directed pair (n*(n-1))', () => {
    const now = Date.now();
    const quotes = new Map<ExchangeType, ExchangeQuote>(
      (['binance', 'okx', 'kucoin', 'mexc'] as ExchangeType[]).map((ex, i) => [
        ex,
        quote(ex, 100 + i, 100.05 + i, now),
      ]),
    );
    expect(service.compute(quotes)).toHaveLength(12);
  });

  it('reports the age of the staler leg', () => {
    const now = Date.now();
    const result = service.compute(
      new Map([
        ['binance', quote('binance', 99.9, 100, now)],
        ['kucoin', quote('kucoin', 101, 101.1, now - 2_000)],
      ]),
    );
    const arb = result.find(
      (o) => o.buyExchange === 'binance' && o.sellExchange === 'kucoin',
    )!;
    expect(arb.worstLegAgeMs).toBeGreaterThanOrEqual(2_000);
    expect(arb.worstLegAgeMs).toBeLessThan(4_000);
  });
});
