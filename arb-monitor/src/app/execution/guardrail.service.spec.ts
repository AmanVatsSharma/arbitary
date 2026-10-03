import { DEFAULT_LIMITS } from '../settings/limits';
import { GuardrailService } from './guardrail.service';

const ticker = (over: Record<string, unknown> = {}) => ({
  symbol: 'BTCUSDT', bidPrice: 59990, askPrice: 60010, receivedAt: Date.now(), ...over,
});

function make(opts: { ticker?: unknown; spent?: number } = {}) {
  const limits = { get: jest.fn(async () => DEFAULT_LIMITS) };
  const db = { dailyNotionalSince: jest.fn(async (_since: Date) => opts.spent ?? 0) };
  const market = { getTickerSnapshot: jest.fn(() => (opts.ticker === undefined ? ticker() : opts.ticker)) };
  return { svc: new GuardrailService(limits as never, db as never, market as never), db, market };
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

  it("applies today's accepted total from the ledger", async () => {
    const { svc, db } = make({ spent: 950 });
    const r = await svc.check(buy);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/daily limit/);
    expect(db.dailyNotionalSince).toHaveBeenCalledTimes(1);
    expect(db.dailyNotionalSince.mock.calls[0][0]).toBeInstanceOf(Date);
  });
});
