import { evaluateOrder, GuardContext, GuardInput } from './guardrail';

const limits = {
  symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000,
  allowAnySymbol: false, maxSpreadBps: 50, minVolume24hUsd: 250_000,
};
const anySymbol = { ...limits, allowAnySymbol: true };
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

describe('evaluateOrder: any listed symbol', () => {
  const eth = (over: Partial<GuardInput> = {}) => market({ symbol: 'ETHUSDT', size: 0.05, ...over }); // 0.05 x 2500 = $125
  const thick = { spreadBps: 4, volume24hUsd: 5_000_000 };
  const open = (over: Partial<GuardContext> = {}) => ctx({ limits: anySymbol, referencePrice: 2500, listed: true, liquidity: thick, ...over });

  it('allows a symbol outside the list when any-symbol is on and the exchange lists it', () => {
    const r = evaluateOrder(eth(), open());
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(125, 6);
  });

  it('refuses a symbol the exchange does not list, naming the exchange', () => {
    const r = evaluateOrder(eth({ exchange: 'okx' }), open({ listed: false }));
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/ETHUSDT is not listed on OKX/);
  });

  it('refuses, failing closed, when the symbol list has not loaded', () => {
    const r = evaluateOrder(eth(), open({ listed: undefined }));
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/list of tradable symbols is not available/);
  });

  it('ignores the catalog for a symbol that is on the always-allowed list', () => {
    const r = evaluateOrder(market(), ctx({ limits: anySymbol, listed: undefined, liquidity: undefined }));
    expect(r.allowed).toBe(true);
  });

  it('still refuses an unlisted-by-owner symbol when any-symbol is off, even if the exchange lists it', () => {
    const r = evaluateOrder(eth(), open({ limits, listed: true }));
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/not in the allowed list/);
  });
});

describe('evaluateOrder: thin markets', () => {
  const eth = (over: Partial<GuardInput> = {}) => market({ symbol: 'ETHUSDT', size: 0.05, ...over });
  const thin = (liquidity: GuardContext['liquidity'], over: Partial<GuardContext> = {}) =>
    ctx({ limits: anySymbol, referencePrice: 2500, listed: true, liquidity, ...over });

  it('refuses a market order when the spread is wider than the limit', () => {
    const r = evaluateOrder(eth(), thin({ spreadBps: 60, volume24hUsd: 5_000_000 }));
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/spread 60.0 bps is over the 50 bps limit/);
  });

  it('refuses a market order when 24h volume is under the minimum', () => {
    const r = evaluateOrder(eth(), thin({ spreadBps: 4, volume24hUsd: 100_000 }));
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/24h volume \$100,000 is under the \$250,000 minimum/);
  });

  it('refuses a market order when the spread or the volume is unknown', () => {
    expect(evaluateOrder(eth(), thin({ spreadBps: null, volume24hUsd: 5_000_000 })).violations.join(' ')).toMatch(/spread .* unknown/);
    expect(evaluateOrder(eth(), thin({ spreadBps: 4, volume24hUsd: null })).violations.join(' ')).toMatch(/volume .* unknown/);
  });

  it('accepts a market order exactly at both thresholds', () => {
    expect(evaluateOrder(eth(), thin({ spreadBps: 50, volume24hUsd: 250_000 })).allowed).toBe(true);
  });

  it('does not apply the rule to a limit order, because the user names the price', () => {
    const r = evaluateOrder(
      { symbol: 'ETHUSDT', side: 'buy', type: 'limit', size: 0.05, limitPrice: 2400 },
      thin({ spreadBps: 900, volume24hUsd: 10 }),
    );
    expect(r.allowed).toBe(true);
  });

  it('does not apply the rule when the price came from the live feed (no liquidity given)', () => {
    expect(evaluateOrder(market(), ctx({ liquidity: undefined })).allowed).toBe(true);
  });

  it('a volume floor of zero switches the volume rule off but keeps the spread rule', () => {
    const noFloor = { ...anySymbol, minVolume24hUsd: 0 };
    expect(evaluateOrder(eth(), thin({ spreadBps: 4, volume24hUsd: 1 }, { limits: noFloor })).allowed).toBe(true);
    expect(evaluateOrder(eth(), thin({ spreadBps: 90, volume24hUsd: 1 }, { limits: noFloor })).allowed).toBe(false);
  });

  it('reports every thin-market problem together', () => {
    const r = evaluateOrder(eth(), thin({ spreadBps: 120, volume24hUsd: 5_000 }));
    expect(r.violations.length).toBe(2);
  });
});
