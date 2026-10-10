import { DEFAULT_LIMITS, LimitsValidationError } from './limits';
import { LimitsService } from './limits.service';

describe('LimitsService', () => {
  it('returns the defaults when nothing is stored', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    expect(await new LimitsService(db as never).get()).toEqual(DEFAULT_LIMITS);
  });
  it('returns stored limits', async () => {
    const stored = { symbols: ['ETHUSDT'], maxOrderUsd: 50, maxDailyUsd: 100, allowAnySymbol: true, maxSpreadBps: 20, minVolume24hUsd: 500_000 };
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [{ value: stored }] }) };
    expect(await new LimitsService(db as never).get()).toEqual(stored);
  });
  it('keeps a row saved before the new fields existed restricted to its own symbol list', async () => {
    const legacy = { symbols: ['ETHUSDT'], maxOrderUsd: 50, maxDailyUsd: 100 };
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [{ value: legacy }] }) };
    expect(await new LimitsService(db as never).get()).toEqual({
      ...legacy, allowAnySymbol: false, maxSpreadBps: 50, minVolume24hUsd: 250_000,
    });
  });
  it('falls back to safe defaults when the stored row is corrupt', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [{ value: { symbols: [] } }] }) };
    expect(await new LimitsService(db as never).get()).toEqual(DEFAULT_LIMITS);
  });
  it('propagates database errors from get() so callers fail closed', async () => {
    const db = { queryStrict: jest.fn().mockRejectedValue(new Error('down')) };
    await expect(new LimitsService(db as never).get()).rejects.toThrow('down');
  });
  it('validates before writing and persists the normalised value', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    const svc = new LimitsService(db as never);
    await expect(svc.put({ symbols: [], maxOrderUsd: 1, maxDailyUsd: 1 })).rejects.toBeInstanceOf(LimitsValidationError);
    expect(db.queryStrict).not.toHaveBeenCalled();
    const saved = await svc.put({ symbols: ['btcusdt'], maxOrderUsd: 10, maxDailyUsd: 20 });
    expect(saved).toEqual({
      symbols: ['BTCUSDT'], maxOrderUsd: 10, maxDailyUsd: 20, allowAnySymbol: false, maxSpreadBps: 50, minVolume24hUsd: 250_000,
    });
    const [sql, params] = db.queryStrict.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_settings/);
    expect(JSON.parse(params[0])).toEqual(saved);
  });
});
