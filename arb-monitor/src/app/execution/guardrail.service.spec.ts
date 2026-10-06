import { DEFAULT_LIMITS } from '../settings/limits';
import { GuardrailService } from './guardrail.service';

const ticker = (over: Record<string, unknown> = {}) => ({
  symbol: 'BTCUSDT', bidPrice: 59990, askPrice: 60010, receivedAt: Date.now(), ...over,
});

function make(opts: { ticker?: unknown; spent?: number; quote?: unknown; symbol?: string } = {}) {
  const limits = { get: jest.fn(async () => DEFAULT_LIMITS) };
  const db = { dailyNotionalSince: jest.fn(async (_since: Date) => opts.spent ?? 0) };
  const market = { getTickerSnapshot: jest.fn(() => (opts.ticker === undefined ? ticker() : opts.ticker)) };
  const micro = {
    symbol: opts.symbol ?? 'BTCUSDT',
    referenceQuote: jest.fn((_venue: string, _maxAgeMs: number) => (opts.quote === undefined ? { bid: 59980, ask: 60020 } : opts.quote)),
  };
  return { svc: new GuardrailService(limits as never, db as never, market as never, micro as never), db, market, micro };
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
