import type { PairLeg } from '@arb-monitor/shared-types';
import { expectedEdge, PairRequestError, parsePairRequest, summarisePair } from './pair';

const ok = { symbol: 'BTCUSDT', size: 0.002, buyExchange: 'okx', sellExchange: 'binance' };
const codeOf = (input: Record<string, unknown>) => {
  try {
    parsePairRequest(input);
  } catch (e) {
    return (e as PairRequestError).code;
  }
  return 'none';
};

describe('parsePairRequest', () => {
  it('parses a valid request and applies the defaults', () => {
    expect(parsePairRequest(ok)).toEqual({
      symbol: 'BTCUSDT', size: 0.002, buyExchange: 'okx', sellExchange: 'binance',
      ifOneLegFails: 'show', firstLeg: 'buy', acceptNegativeEdge: false,
    });
  });

  it('keeps the owner\'s choices', () => {
    const r = parsePairRequest({ ...ok, ifOneLegFails: 'sequential', firstLeg: 'sell', acceptNegativeEdge: true });
    expect(r).toMatchObject({ ifOneLegFails: 'sequential', firstLeg: 'sell', acceptNegativeEdge: true });
  });

  it('refuses the same exchange on both legs', () => {
    expect(codeOf({ ...ok, sellExchange: 'okx' })).toBe('pair_same_exchange');
  });

  it.each([['buyExchange', 'coinbase'], ['sellExchange', 'nope'], ['buyExchange', undefined]])('refuses an unknown or missing %s', (k, v) => {
    expect(codeOf({ ...ok, [k as string]: v })).toBe('exchange_not_supported');
  });

  it('refuses a bad symbol, size, policy or first leg', () => {
    expect(codeOf({ ...ok, symbol: undefined })).toBe('symbol_required');
    expect(codeOf({ ...ok, symbol: 'btc' })).toBe('symbol_invalid');
    expect(codeOf({ ...ok, symbol: 'BTCUSDC' })).toBe('symbol_unsupported');
    expect(codeOf({ ...ok, size: 0 })).toBe('size_invalid');
    expect(codeOf({ ...ok, size: '1' })).toBe('size_invalid');
    expect(codeOf({ ...ok, ifOneLegFails: 'yolo' })).toBe('pair_policy_invalid');
    expect(codeOf({ ...ok, firstLeg: 'middle' })).toBe('pair_policy_invalid');
  });

  it('requires a boolean for the negative-edge confirmation when given', () => {
    expect(codeOf({ ...ok, acceptNegativeEdge: 'yes' })).toBe('pair_policy_invalid');
  });
});

describe('expectedEdge', () => {
  it('is the price gap after both taker fees, in basis points', () => {
    // buy at 100000, sell at 100020: 2 bps gross, minus 5 and 10 bps of fees
    const e = expectedEdge(100_000, 100_020, 5, 10);
    expect(e.grossBps).toBeCloseTo(2, 9);
    expect(e.netBps).toBeCloseTo(-13, 9);
  });

  it('is positive only when the gap beats both fees', () => {
    expect(expectedEdge(100_000, 100_200, 5, 10).netBps).toBeCloseTo(5, 9);
  });

  it('is unknown without usable prices', () => {
    expect(expectedEdge(0, 100, 5, 5)).toEqual({ grossBps: null, netBps: null });
    expect(expectedEdge(100, NaN, 5, 5)).toEqual({ grossBps: null, netBps: null });
  });
});

const leg = (side: 'buy' | 'sell', exchange: 'okx' | 'binance', over: Partial<PairLeg> = {}): PairLeg => ({
  exchange, side, state: 'filled', filledSize: 0.002, avgFillPrice: 60_000, orderId: `o_${side}`, ...over,
});

describe('summarisePair', () => {
  const buy = (o: Partial<PairLeg> = {}) => leg('buy', 'okx', o);
  const sell = (o: Partial<PairLeg> = {}) => leg('sell', 'binance', o);

  it('both legs filled the same size is filled_both with nothing left over', () => {
    expect(summarisePair('BTCUSDT', buy(), sell())).toEqual({ outcome: 'filled_both' });
  });

  it('neither leg filled is none', () => {
    const r = summarisePair('BTCUSDT', buy({ state: 'failed', filledSize: 0 }), sell({ state: 'not_sent', filledSize: 0 }));
    expect(r).toEqual({ outcome: 'none' });
  });

  it('only the buy leg filled leaves a long position: the closing order sells it on the buy exchange', () => {
    const r = summarisePair('BTCUSDT', buy(), sell({ state: 'failed', filledSize: 0 }));
    expect(r.outcome).toBe('exposed');
    expect(r.exposure?.uncertain).toBe(false);
    expect(r.exposure?.close).toEqual({ exchange: 'okx', side: 'sell', size: 0.002 });
    expect(r.exposure?.description).toMatch(/bought 0\.002 BTC on OKX/);
  });

  it('only the sell leg filled leaves a short position: the closing order buys it back on the sell exchange', () => {
    const r = summarisePair('BTCUSDT', buy({ state: 'failed', filledSize: 0 }), sell());
    expect(r.exposure?.close).toEqual({ exchange: 'binance', side: 'buy', size: 0.002 });
    expect(r.exposure?.description).toMatch(/sold 0\.002 BTC on Binance/);
  });

  it('different partial fills leave the difference', () => {
    const r = summarisePair('BTCUSDT', buy({ state: 'partial', filledSize: 0.002 }), sell({ state: 'partial', filledSize: 0.0015 }));
    expect(r.outcome).toBe('exposed');
    expect(r.exposure?.close?.size).toBeCloseTo(0.0005, 12);
    expect(r.exposure?.close).toMatchObject({ exchange: 'okx', side: 'sell' });
  });

  it('an unconfirmed or still-open leg makes the exposure uncertain and offers no closing order', () => {
    const a = summarisePair('BTCUSDT', buy(), sell({ state: 'unconfirmed', filledSize: 0 }));
    expect(a.outcome).toBe('exposed');
    expect(a.exposure?.uncertain).toBe(true);
    expect(a.exposure?.close).toBeUndefined();
    expect(a.exposure?.description).toMatch(/check/i);
    const b = summarisePair('BTCUSDT', buy({ state: 'open', filledSize: 0 }), sell());
    expect(b.exposure?.uncertain).toBe(true);
  });

  it('two unconfirmed legs are uncertain too, not none', () => {
    const r = summarisePair('BTCUSDT', buy({ state: 'unconfirmed', filledSize: 0 }), sell({ state: 'unconfirmed', filledSize: 0 }));
    expect(r.outcome).toBe('exposed');
    expect(r.exposure?.uncertain).toBe(true);
  });
});
