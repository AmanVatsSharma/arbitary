import { DEFAULT_LIMITS, OrderLimits } from '../settings/limits';
import { GuardrailService } from './guardrail.service';

const ticker = (over: Record<string, unknown> = {}) => ({
  symbol: 'BTCUSDT', bidPrice: 59990, askPrice: 60010, receivedAt: Date.now(), ...over,
});

function make(opts: { ticker?: unknown; spent?: number; quote?: unknown; symbol?: string; limits?: OrderLimits; instruments?: unknown } = {}) {
  const limits = { get: jest.fn(async () => opts.limits ?? DEFAULT_LIMITS) };
  const db = { dailyNotionalSince: jest.fn(async (_since: Date) => opts.spent ?? 0) };
  const market = { getTickerSnapshot: jest.fn(() => (opts.ticker === undefined ? ticker() : opts.ticker)) };
  const micro = {
    symbol: opts.symbol ?? 'BTCUSDT',
    referenceQuote: jest.fn((_venue: string, _maxAgeMs: number) => (opts.quote === undefined ? { bid: 59980, ask: 60020 } : opts.quote)),
  };
  return { svc: new GuardrailService(limits as never, db as never, market as never, micro as never, opts.instruments as never), db, market, micro };
}

const buy = { symbol: 'BTCUSDT', side: 'buy' as const, type: 'market' as const, size: 0.002 };

describe('GuardrailService', () => {
  it('prices a market buy from the live best ask', async () => {
    const r = await make().svc.check(buy);
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(0.002 * 60010, 6);
  });

  it('prices a market sell from the live best bid', async () => {
    const r = await make().svc.check({ ...buy, side: 'sell' });
    expect(r.notionalUsd).toBeCloseTo(0.002 * 59990, 6);
  });

  it('refuses to guess when the ticker is stale', async () => {
    const r = await make({ ticker: ticker({ receivedAt: Date.now() - 60_000 }) }).svc.check(buy);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/No fresh reference price/);
  });

  it('refuses to guess when the ticker is for a different symbol or missing', async () => {
    expect((await make({ ticker: ticker({ symbol: 'ETHUSDT' }) }).svc.check(buy)).allowed).toBe(false);
    expect((await make({ ticker: null }).svc.check(buy)).allowed).toBe(false);
  });

  it("prices an order on another exchange from that exchange's own live quote", async () => {
    const { svc, micro } = make();
    const buyR = await svc.check({ ...buy, exchange: 'okx' });
    expect(buyR.allowed).toBe(true);
    expect(buyR.notionalUsd).toBeCloseTo(0.002 * 60020, 6);
    expect(micro.referenceQuote).toHaveBeenCalledWith('okx', expect.any(Number));
    const sellR = await svc.check({ ...buy, exchange: 'mexc', side: 'sell' });
    expect(sellR.notionalUsd).toBeCloseTo(0.002 * 59980, 6);
  });

  it('does not use the Binance ticker for another exchange', async () => {
    const { svc, market } = make({ quote: null });
    const r = await svc.check({ ...buy, exchange: 'kucoin' });
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/No fresh reference price/);
    expect(market.getTickerSnapshot).not.toHaveBeenCalled();
  });

  it('refuses another exchange for a symbol the feeds do not track', async () => {
    const { svc, micro } = make({ symbol: 'ETHUSDT' });
    const r = await svc.check({ ...buy, exchange: 'okx' });
    expect(r.allowed).toBe(false);
    expect(micro.referenceQuote).not.toHaveBeenCalled();
  });

  it('refuses another exchange when the live feed service is not available', async () => {
    const limits = { get: jest.fn(async () => DEFAULT_LIMITS) };
    const db = { dailyNotionalSince: jest.fn(async () => 0) };
    const market = { getTickerSnapshot: jest.fn(() => ticker()) };
    const svc = new GuardrailService(limits as never, db as never, market as never);
    expect((await svc.check({ ...buy, exchange: 'okx' })).allowed).toBe(false);
  });

  it('counts value already committed in the same action (pending) toward the daily limit', async () => {
    const { svc } = make({ spent: 500 });
    const alone = await svc.check(buy);
    expect(alone.allowed).toBe(true);
    const withPending = await svc.check({ ...buy, pendingUsd: 600 });
    expect(withPending.allowed).toBe(false);
    expect(withPending.violations.join(' ')).toMatch(/daily limit/);
  });

  it('exposes the reference price of an exchange for the pair edge check', () => {
    const { svc } = make();
    expect(svc.referencePriceFor('binance', 'BTCUSDT', 'buy')).toBe(60010);
    expect(svc.referencePriceFor('binance', 'BTCUSDT', 'sell')).toBe(59990);
    expect(svc.referencePriceFor('okx', 'BTCUSDT', 'buy')).toBe(60020);
    expect(svc.referencePriceFor('okx', 'ETHUSDT', 'buy')).toBeNull();
  });

  it("applies today's accepted total from the ledger", async () => {
    const { svc, db } = make({ spent: 950 });
    const r = await svc.check(buy);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/daily limit/);
    expect(db.dailyNotionalSince).toHaveBeenCalledTimes(1);
    expect(db.dailyNotionalSince.mock.calls[0][0]).toBeInstanceOf(Date);
  });
});

/** The bulk-snapshot service, as the guardrail sees it. */
function instrumentsStub(over: Record<string, unknown> = {}) {
  return {
    referenceQuote: jest.fn((_ex: string, symbol: string, _maxAgeMs: number) => (symbol === 'ETHUSDT' ? { bid: 2500, ask: 2501 } : null)),
    catalogReady: jest.fn(() => true),
    listed: jest.fn((_ex: string, symbol: string) => symbol === 'ETHUSDT'),
    liquidity: jest.fn(() => ({ spreadBps: 4, volume24hUsd: 5_000_000 })),
    ...over,
  };
}
const eth = { symbol: 'ETHUSDT', side: 'buy' as const, type: 'market' as const, size: 0.05 }; // 0.05 x 2501 = about $125

describe('GuardrailService with the instruments snapshot', () => {
  it('prices a symbol the live feeds do not track from the snapshot, on any exchange', async () => {
    const instruments = instrumentsStub();
    const { svc } = make({ instruments });
    const binance = await svc.check(eth);
    expect(binance.allowed).toBe(true);
    expect(binance.notionalUsd).toBeCloseTo(0.05 * 2501, 6);
    expect(instruments.referenceQuote).toHaveBeenCalledWith('binance', 'ETHUSDT', expect.any(Number));
    const okxSell = await svc.check({ ...eth, exchange: 'okx', side: 'sell' });
    expect(okxSell.allowed).toBe(true);
    expect(okxSell.notionalUsd).toBeCloseTo(0.05 * 2500, 6);
  });

  it('prices a Bitget order from the snapshot, because Bitget has no live feed (even for the symbol the feeds track)', async () => {
    const instruments = instrumentsStub({ referenceQuote: jest.fn(() => ({ bid: 59995, ask: 60005 })), listed: jest.fn(() => true) });
    const { svc, micro } = make({ quote: null, instruments });
    const r = await svc.check({ ...buy, exchange: 'bitget' });
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(0.002 * 60005, 6);
    expect(micro.referenceQuote).toHaveBeenCalledWith('bitget', expect.any(Number));
    expect(instruments.referenceQuote).toHaveBeenCalledWith('bitget', 'BTCUSDT', expect.any(Number));
  });

  it('keeps the live feed first for its own symbol and applies no thin-market rule to it', async () => {
    const instruments = instrumentsStub({ liquidity: jest.fn(() => ({ spreadBps: 900, volume24hUsd: 1 })) });
    const { svc } = make({ instruments });
    const r = await svc.check(buy);
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(0.002 * 60010, 6);
    expect(instruments.referenceQuote).not.toHaveBeenCalled();
  });

  it('falls back to the snapshot when the live ticker is stale, and then applies the thin-market rule', async () => {
    const instruments = instrumentsStub({
      referenceQuote: jest.fn(() => ({ bid: 59995, ask: 60005 })),
      listed: jest.fn(() => true),
    });
    const { svc } = make({ ticker: ticker({ receivedAt: Date.now() - 60_000 }), instruments });
    const r = await svc.check(buy);
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(0.002 * 60005, 6);
  });

  it('refuses a symbol the exchange does not list', async () => {
    const { svc } = make({ instruments: instrumentsStub({ listed: jest.fn(() => false), referenceQuote: jest.fn(() => ({ bid: 1, ask: 2 })) }) });
    const r = await svc.check(eth);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/not listed on Binance/);
  });

  it('fails closed while the symbol list has not loaded', async () => {
    const { svc } = make({ instruments: instrumentsStub({ catalogReady: jest.fn(() => false) }) });
    const r = await svc.check(eth);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/list of tradable symbols is not available/);
  });

  it('refuses a market order in a thin market but allows a limit order there', async () => {
    const thin = instrumentsStub({ liquidity: jest.fn(() => ({ spreadBps: 120, volume24hUsd: 5_000 })) });
    const { svc } = make({ instruments: thin });
    const market = await svc.check(eth);
    expect(market.allowed).toBe(false);
    expect(market.violations.join(' ')).toMatch(/spread 120.0 bps/);
    const limit = await svc.check({ symbol: 'ETHUSDT', side: 'buy', type: 'limit', size: 0.05, limitPrice: 2400 });
    expect(limit.allowed).toBe(true);
  });

  it('treats a priced symbol with no liquidity record as unknown, not as fine', async () => {
    const { svc } = make({ instruments: instrumentsStub({ liquidity: jest.fn(() => null) }) });
    const r = await svc.check(eth);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/unknown/);
  });

  it('does not need the catalog for a symbol on the always-allowed list', async () => {
    const limits: OrderLimits = { ...DEFAULT_LIMITS, symbols: ['BTCUSDT', 'ETHUSDT'], allowAnySymbol: false };
    const instruments = instrumentsStub({ catalogReady: jest.fn(() => false) });
    const { svc } = make({ limits, instruments });
    expect((await svc.check(eth)).allowed).toBe(true);
  });

  it('refuses an unlisted-by-owner symbol when any-symbol is off, even though the exchange lists it', async () => {
    const limits: OrderLimits = { ...DEFAULT_LIMITS, allowAnySymbol: false };
    const { svc } = make({ limits, instruments: instrumentsStub() });
    const r = await svc.check(eth);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/not in the allowed list/);
  });

  it('exposes the reference price of any symbol for the pair edge check', () => {
    const { svc } = make({ instruments: instrumentsStub() });
    expect(svc.referencePriceFor('binance', 'ETHUSDT', 'buy')).toBe(2501);
    expect(svc.referencePriceFor('mexc', 'ETHUSDT', 'sell')).toBe(2500);
    expect(svc.referencePriceFor('mexc', 'NOPEUSDT', 'sell')).toBeNull();
  });

  it('behaves as before for a symbol outside the list when no snapshot service exists', async () => {
    const { svc } = make();
    const r = await svc.check(eth);
    expect(r.allowed).toBe(false);
  });
});
