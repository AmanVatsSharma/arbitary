import { checkTicket, quickSize, thinMarketProblems, TicketContext, TicketInput } from './order-math';

const limits = {
  symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000,
  allowAnySymbol: false, maxSpreadBps: 50, minVolume24hUsd: 250_000,
};
const anySymbol = { ...limits, allowAnySymbol: true };
const ctx = (over: Partial<TicketContext> = {}): TicketContext => ({
  limits, spentTodayUsd: 0, referencePrice: 60000, connected: true, ...over,
});
const t = (over: Partial<TicketInput> = {}): TicketInput => ({
  side: 'buy', type: 'market', symbol: 'BTCUSDT', sizeText: '0.002', priceText: '', ...over,
});

describe('checkTicket', () => {
  it('accepts a small market order and estimates its value from the live price', () => {
    const r = checkTicket(t(), ctx());
    expect(r.ok).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(120, 6);
    expect(r.problems).toEqual([]);
  });
  it('blocks everything while Binance is not connected', () => {
    expect(checkTicket(t(), ctx({ connected: false })).problems.join(' ')).toMatch(/Connect Binance/);
  });
  it.each(['', '0', '-1', 'abc', 'Infinity'])('rejects size %p', (sizeText) => {
    expect(checkTicket(t({ sizeText }), ctx()).problems.join(' ')).toMatch(/size/i);
  });
  it('blocks a market order while there is no fresh live price to estimate it from', () => {
    const r = checkTicket(t(), ctx({ referencePrice: null }));
    expect(r.ok).toBe(false);
    expect(r.notionalUsd).toBeNull();
    expect(r.problems.join(' ')).toMatch(/live (Binance )?price/i);
  });
  it('does not need a live price for a limit order, which is valued from its own price', () => {
    const r = checkTicket(t({ type: 'limit', priceText: '60000' }), ctx({ referencePrice: null }));
    expect(r.ok).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(120, 6);
  });
  it('requires a positive limit price and prices limit orders from it', () => {
    expect(checkTicket(t({ type: 'limit', priceText: '' }), ctx()).problems.join(' ')).toMatch(/limit price/i);
    const r = checkTicket(t({ type: 'limit', priceText: '50000', sizeText: '0.002' }), ctx({ referencePrice: null }));
    expect(r.ok).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(100, 6);
  });
  it('flags a symbol outside the allowlist, an over-size order and the daily cap', () => {
    expect(checkTicket(t({ symbol: 'XRPUSDT', type: 'limit', priceText: '1' }), ctx()).problems.join(' ')).toMatch(/not in your allowed symbols/);
    expect(checkTicket(t({ sizeText: '0.01' }), ctx()).problems.join(' ')).toMatch(/per-order limit/);
    expect(checkTicket(t(), ctx({ spentTodayUsd: 900 })).problems.join(' ')).toMatch(/daily limit/);
  });
  it('warns instead of guessing when usage or limits are unavailable', () => {
    const r = checkTicket(t(), ctx({ spentTodayUsd: null }));
    expect(r.ok).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/daily usage/i);
    expect(checkTicket(t(), ctx({ limits: null })).warnings.join(' ')).toMatch(/limits/i);
  });
  it('has no notional when there is no price at all', () => {
    expect(checkTicket(t(), ctx({ referencePrice: null })).notionalUsd).toBeNull();
  });
});

describe('checkTicket names the chosen exchange', () => {
  it('says which exchange to connect', () => {
    expect(checkTicket(t(), ctx({ connected: false, exchangeLabel: 'OKX' })).problems.join(' ')).toMatch(/Connect OKX in Settings first/);
  });

  it('says whose live price it is waiting for', () => {
    const r = checkTicket(t({ symbol: 'BTCUSDT' }), ctx({ referencePrice: null, exchangeLabel: 'KuCoin' }));
    expect(r.problems.join(' ')).toMatch(/fresh live KuCoin price/);
  });
});

describe('checkTicket for any listed symbol', () => {
  const eth = (over: Partial<TicketInput> = {}) => t({ symbol: 'ETHUSDT', sizeText: '0.05', ...over }); // 0.05 x 2500 = $125
  const open = (over: Partial<TicketContext> = {}) =>
    ctx({ limits: anySymbol, referencePrice: 2500, listed: true, liquidity: { spreadBps: 4, volume24hUsd: 5_000_000 }, ...over });

  it('prices a market order for any symbol from the price it is given (no more BTC-only rule)', () => {
    const r = checkTicket(eth(), open());
    expect(r.ok).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(125, 6);
  });

  it('waits for a live price for any symbol, not just one', () => {
    const r = checkTicket(eth(), open({ referencePrice: null }));
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/Waiting for a fresh live Binance price/);
  });

  it('accepts a symbol outside the list when any-symbol is on, and refuses it when off', () => {
    expect(checkTicket(eth(), open()).ok).toBe(true);
    const off = checkTicket(eth(), open({ limits })).problems.join(' ');
    expect(off).toMatch(/not in your allowed symbols \(BTCUSDT\)/);
  });

  it('says so when the exchange does not list the symbol', () => {
    const r = checkTicket(eth(), open({ listed: false, exchangeLabel: 'OKX' }));
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/ETHUSDT is not listed on OKX/);
  });

  it('does not complain about listing while that is still unknown', () => {
    expect(checkTicket(eth(), open({ listed: undefined })).problems).toEqual([]);
  });

  it('does not need the exchange to list a symbol that is on the always-allowed list', () => {
    expect(checkTicket(t(), ctx({ limits: anySymbol, listed: false })).ok).toBe(true);
  });
});

describe('checkTicket thin-market advice (mirrors the server)', () => {
  const eth = (over: Partial<TicketInput> = {}) => t({ symbol: 'ETHUSDT', sizeText: '0.05', ...over });
  const thin = (liquidity: TicketContext['liquidity'], over: Partial<TicketContext> = {}) =>
    ctx({ limits: anySymbol, referencePrice: 2500, listed: true, liquidity, ...over });

  it('blocks a market order when the spread is wider than the limit, and says to use a limit order', () => {
    const r = checkTicket(eth(), thin({ spreadBps: 80, volume24hUsd: 5_000_000 }));
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/spread \(80\.0 bps\) is wider than your 50 bps limit.*limit order/i);
  });

  it('blocks a market order when 24h volume is under the minimum', () => {
    const r = checkTicket(eth(), thin({ spreadBps: 4, volume24hUsd: 100_000 }));
    expect(r.problems.join(' ')).toMatch(/\$100,000 in the last 24 hours, under your \$250,000 minimum/);
  });

  it('blocks a market order when the spread or volume is unknown', () => {
    expect(checkTicket(eth(), thin({ spreadBps: null, volume24hUsd: 5_000_000 })).problems.join(' ')).toMatch(/spread .* unknown/i);
    expect(checkTicket(eth(), thin({ spreadBps: 4, volume24hUsd: null })).problems.join(' ')).toMatch(/volume .* unknown/i);
  });

  it('lets a limit order through a thin market', () => {
    const r = checkTicket(eth({ type: 'limit', priceText: '2400' }), thin({ spreadBps: 900, volume24hUsd: 10 }));
    expect(r.ok).toBe(true);
  });

  it('does not judge a market it has no liquidity data for (the live-feed symbol)', () => {
    expect(checkTicket(t(), ctx({ liquidity: undefined })).ok).toBe(true);
  });

  it('a volume floor of zero switches off the volume rule only', () => {
    const noFloor = { ...anySymbol, minVolume24hUsd: 0 };
    expect(checkTicket(eth(), thin({ spreadBps: 4, volume24hUsd: 1 }, { limits: noFloor })).ok).toBe(true);
    expect(checkTicket(eth(), thin({ spreadBps: 90, volume24hUsd: 1 }, { limits: noFloor })).ok).toBe(false);
  });
});

describe('thinMarketProblems (shared by the single and two-leg tickets)', () => {
  it('lists every problem for a market, and nothing for a healthy one', () => {
    expect(thinMarketProblems('ETHUSDT', anySymbol, { spreadBps: 120, volume24hUsd: 5_000 })).toHaveLength(2);
    expect(thinMarketProblems('ETHUSDT', anySymbol, { spreadBps: 4, volume24hUsd: 5_000_000 })).toEqual([]);
  });

  it('has no opinion without liquidity data', () => {
    expect(thinMarketProblems('BTCUSDT', anySymbol, undefined)).toEqual([]);
  });
});

describe('quickSize (the 25, 50, 75 and 100 percent buttons)', () => {
  it('a buy spends that share of the quote balance at the price: size = share x USDT / price', () => {
    expect(quickSize(50, 'buy', 1000, 2500)).toBe('0.2');
    expect(quickSize(25, 'buy', 1000, 2500)).toBe('0.1');
  });

  it('a sell offers that share of the coin balance', () => {
    expect(quickSize(25, 'sell', 2, 2500)).toBe('0.5');
    expect(quickSize(100, 'sell', 1.23456789, 2500)).toBe('1.23456789');
  });

  it('never rounds up past what is held: 100 percent of a buy is floored, so the order can be afforded', () => {
    // 100 USDT at 3 is 33.333..., which floors to 33.33333333
    expect(quickSize(100, 'buy', 100, 3)).toBe('33.33333333');
    expect(Number(quickSize(100, 'buy', 100, 3)) * 3).toBeLessThanOrEqual(100);
  });

  it('writes small sizes without exponent notation', () => {
    expect(quickSize(100, 'buy', 0.001, 100000)).toBe('0.00000001');
  });

  it('is null when there is nothing to size from: no balance, no price, or a size that rounds to zero', () => {
    expect(quickSize(50, 'buy', 0, 2500)).toBeNull();
    expect(quickSize(50, 'buy', 1000, null)).toBeNull();
    expect(quickSize(50, 'buy', 1000, 0)).toBeNull();
    expect(quickSize(50, 'sell', undefined as unknown as number, 2500)).toBeNull();
    expect(quickSize(100, 'buy', 0.0000001, 100000)).toBeNull();
  });

  it('rejects a share outside 1 to 100', () => {
    expect(quickSize(0, 'sell', 5, 1)).toBeNull();
    expect(quickSize(101, 'sell', 5, 1)).toBeNull();
  });
});
