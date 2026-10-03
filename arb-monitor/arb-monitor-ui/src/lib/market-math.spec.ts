import { bestBidAsk, freshQuotes, isFresh, QUOTE_STALE_AFTER_MS, referenceMid } from './market-math';

const NOW = 1_000_000;
const q = (exchange: string, bid: number, ask: number, ageMs = 0) =>
  ({ exchange, symbol: 'X', bid, ask, last: null, rttMs: null, source: 'rest', receivedAt: NOW - ageMs }) as never;

describe('isFresh', () => {
  it('keeps a quote exactly at the cut-off and drops one a millisecond older', () => {
    expect(isFresh(q('binance', 1, 2, QUOTE_STALE_AFTER_MS), NOW)).toBe(true);
    expect(isFresh(q('binance', 1, 2, QUOTE_STALE_AFTER_MS + 1), NOW)).toBe(false);
  });
  it('drops a quote with a missing side', () => {
    expect(isFresh(q('binance', 0, 2), NOW)).toBe(false);
    expect(isFresh(q('binance', 1, 0), NOW)).toBe(false);
  });
});

describe('freshQuotes', () => {
  it('filters out stale quotes', () => {
    const quotes = [q('binance', 1, 2), q('okx', 1, 2, 60_000)];
    expect(freshQuotes(quotes, NOW).map((x) => x.exchange)).toEqual(['binance']);
  });
});

describe('bestBidAsk', () => {
  it('takes the highest bid and the lowest ask across the given quotes', () => {
    const fresh = [q('binance', 100, 102), q('okx', 101, 103), q('mexc', 99, 101.5)];
    expect(bestBidAsk(fresh)).toEqual({ bestBid: 101, bestAsk: 101.5 });
  });
  it('is null/null with no quotes', () => {
    expect(bestBidAsk([])).toEqual({ bestBid: null, bestAsk: null });
  });
});

describe('referenceMid', () => {
  it('prefers the Binance mid', () => {
    const fresh = [q('okx', 200, 202), q('binance', 100, 102)];
    expect(referenceMid(fresh)).toBe(101);
  });
  it('falls back to the mean of the other mids when Binance is absent', () => {
    const fresh = [q('okx', 100, 102), q('mexc', 102, 104)];
    expect(referenceMid(fresh)).toBe(102);
  });
  it('is null with no quotes', () => {
    expect(referenceMid([])).toBeNull();
  });
});
