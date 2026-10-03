import { evaluateOrder, GuardContext, GuardInput } from './guardrail';

const limits = { symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 };
const ctx = (over: Partial<GuardContext> = {}): GuardContext => ({
  limits,
  referencePrice: 60000,
  spentTodayUsd: 0,
  ...over,
});
const market = (over: Partial<GuardInput> = {}): GuardInput => ({
  symbol: 'BTCUSDT',
  side: 'buy',
  type: 'market',
  size: 0.002,
  ...over,
});

describe('evaluateOrder', () => {
  it('allows a small market order and reports its notional', () => {
    const r = evaluateOrder(market(), ctx());
    expect(r.allowed).toBe(true);
    expect(r.violations).toEqual([]);
    expect(r.notionalUsd).toBeCloseTo(120, 6);
  });

  it('rejects a symbol that is not on the allowlist', () => {
    const r = evaluateOrder(market({ symbol: 'ETHUSDT', size: 0.01 }), ctx({ referencePrice: 3000 }));
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/not in the allowed list/);
  });

  it('rejects an order above the per-order cap', () => {
    const r = evaluateOrder(market({ size: 0.01 }), ctx()); // $600
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/per-order limit of \$250\.00/);
  });

  it('allows an order exactly at the per-order cap', () => {
    const r = evaluateOrder(market({ size: 2.5 }), ctx({ referencePrice: 100 })); // $250.00 exactly
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBe(250);
  });

  it("rejects when today's total would pass the daily cap", () => {
    const r = evaluateOrder(market(), ctx({ spentTodayUsd: 900 })); // 900 + 120 = 1020
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/daily limit of \$1000\.00/);
  });

  it('allows an order that lands exactly on the daily cap', () => {
    const r = evaluateOrder(market({ size: 1.2 }), ctx({ referencePrice: 100, spentTodayUsd: 880 })); // 880 + 120
    expect(r.allowed).toBe(true);
  });

  it('refuses a market order with no fresh reference price (fail closed)', () => {
    const r = evaluateOrder(market(), ctx({ referencePrice: null }));
    expect(r.allowed).toBe(false);
    expect(r.notionalUsd).toBeNull();
    expect(r.violations.join(' ')).toMatch(/No fresh reference price for BTCUSDT/);
  });

  it('prices a limit order from its limit price, not the market reference', () => {
    const r = evaluateOrder(
      { symbol: 'BTCUSDT', side: 'sell', type: 'limit', size: 0.002, limitPrice: 50000 },
      ctx({ referencePrice: null }),
    );
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(100, 6);
  });

  it('reports a single clear violation for a limit order without a price', () => {
    const r = evaluateOrder({ symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.002 }, ctx());
    expect(r.allowed).toBe(false);
    expect(r.violations).toEqual(['Limit orders need a positive price']);
  });

  it.each([0, -1, NaN, Infinity])('rejects size %p', (size) => {
    const r = evaluateOrder(market({ size }), ctx());
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/positive number/);
  });

  it('treats sells the same as buys', () => {
    expect(evaluateOrder(market({ side: 'sell', size: 0.01 }), ctx()).allowed).toBe(false);
  });

  it('reports every violation together', () => {
    const r = evaluateOrder(market({ symbol: 'ETHUSDT', size: 1 }), ctx({ referencePrice: 3000, spentTodayUsd: 999 }));
    expect(r.violations.length).toBe(3); // symbol + per-order + daily
  });
});
