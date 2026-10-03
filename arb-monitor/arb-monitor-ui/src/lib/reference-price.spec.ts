import { binanceReferencePrice, REFERENCE_PRICE_MAX_AGE_MS } from './reference-price';

const NOW = 1_000_000;
const quote = (over: Record<string, unknown> = {}) => ({
  exchange: 'binance',
  symbol: 'BTCUSDT',
  bid: 60_000,
  ask: 60_010,
  last: 60_005,
  rttMs: 12,
  source: 'ws',
  receivedAt: NOW - 1_000,
  ...over,
});

describe('binanceReferencePrice', () => {
  it('uses the ask for a buy and the bid for a sell', () => {
    expect(binanceReferencePrice([quote()] as never, 'buy', NOW)).toEqual({ price: 60_010, ageMs: 1_000 });
    expect(binanceReferencePrice([quote()] as never, 'sell', NOW)).toEqual({ price: 60_000, ageMs: 1_000 });
  });

  it('ignores other exchanges', () => {
    const quotes = [quote({ exchange: 'okx', ask: 1 }), quote()];
    expect(binanceReferencePrice(quotes as never, 'buy', NOW)?.price).toBe(60_010);
    expect(binanceReferencePrice([quote({ exchange: 'okx' })] as never, 'buy', NOW)).toBeNull();
  });

  it('refuses a stale quote, matching the backend freshness rule', () => {
    const old = quote({ receivedAt: NOW - REFERENCE_PRICE_MAX_AGE_MS - 1 });
    expect(binanceReferencePrice([old] as never, 'buy', NOW)).toBeNull();
    const edge = quote({ receivedAt: NOW - REFERENCE_PRICE_MAX_AGE_MS });
    expect(binanceReferencePrice([edge] as never, 'buy', NOW)).not.toBeNull();
  });

  it('refuses zero, negative or non-finite prices', () => {
    expect(binanceReferencePrice([quote({ ask: 0 })] as never, 'buy', NOW)).toBeNull();
    expect(binanceReferencePrice([quote({ bid: -1 })] as never, 'sell', NOW)).toBeNull();
    expect(binanceReferencePrice([quote({ ask: NaN })] as never, 'buy', NOW)).toBeNull();
  });

  it('returns null when there are no quotes', () => {
    expect(binanceReferencePrice([], 'buy', NOW)).toBeNull();
  });
});
