import { checkTicket, TicketContext, TicketInput } from './order-math';

const limits = { symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 };
const ctx = (over: Partial<TicketContext> = {}): TicketContext => ({
  limits, spentTodayUsd: 0, referencePrice: 60000, trackedSymbol: 'BTCUSDT', connected: true, ...over,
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
  it('only allows market orders on the tracked symbol', () => {
    const r = checkTicket(t({ symbol: 'ETHUSDT' }), ctx({ limits: { ...limits, symbols: ['BTCUSDT', 'ETHUSDT'] } }));
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/Market orders are only available for BTCUSDT/);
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
