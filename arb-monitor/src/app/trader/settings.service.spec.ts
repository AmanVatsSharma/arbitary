import { DatabaseUnavailableError } from '../database/database.service';
import { defaultSettings } from './settings';
import { ArbitrageSettingsService, SettingsValidationError } from './settings.service';

function make(rows: unknown[] = []) {
  const db = {
    query: jest.fn(async () => ({ rows })),
    queryStrict: jest.fn(async () => ({ rows: [] })),
  };
  return { svc: new ArbitrageSettingsService(db as never), db };
}

describe('ArbitrageSettingsService', () => {
  it('uses the defaults when nothing is stored, or the database is down', async () => {
    const a = make([]);
    await a.svc.load();
    expect(a.svc.get()).toEqual(defaultSettings());
    const b = make();
    b.db.query.mockResolvedValue(null as never);
    await b.svc.load();
    expect(b.svc.get()).toEqual(defaultSettings());
  });

  it('restores saved settings, with live coming back off', async () => {
    const saved = defaultSettings();
    saved.trader.minNetBps = 14;
    const { svc } = make([{ value: { ...saved, mode: 'live' } }]);
    await svc.load();
    expect(svc.get().trader.minNetBps).toBe(14);
    expect(svc.get().mode).toBe('off');
  });

  it('applies a valid update, saves it, and keeps the mode as it was', async () => {
    const { svc, db } = make();
    await svc.setMode('dry_run');
    const out = await svc.update({ trader: { minNetBps: 20 } });
    expect(out.trader.minNetBps).toBe(20);
    expect(out.mode).toBe('dry_run');
    expect(svc.get().trader.minNetBps).toBe(20);
    const [sql, params] = db.queryStrict.mock.calls[0] as unknown as [string, string[]];
    expect(sql).toMatch(/INSERT INTO arb_settings/);
    expect(sql).toMatch(/'arbitrage'/);
    expect(JSON.parse(params[0]).trader.minNetBps).toBe(20);
  });

  it('refuses an invalid update with the reasons, and changes and saves nothing', async () => {
    const { svc, db } = make();
    await expect(svc.update({ trader: { maxNotionalUsd: -5 } })).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(svc.update({ trader: { maxNotionalUsd: -5 } })).rejects.toMatchObject({ errors: [expect.stringContaining('maxNotionalUsd')] });
    expect(svc.get().trader.maxNotionalUsd).toBe(100);
    expect(db.queryStrict).not.toHaveBeenCalled();
  });

  it('keeps the old settings when saving fails (database down): the form must not look saved', async () => {
    const { svc, db } = make();
    db.queryStrict.mockRejectedValue(new DatabaseUnavailableError());
    await expect(svc.update({ trader: { minNetBps: 20 } })).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect(svc.get().trader.minNetBps).toBe(8);
  });

  it('switches the mode in memory first, so the stop button works even when the database is down', async () => {
    const { svc, db } = make();
    db.query.mockRejectedValue(new Error('down') as never);
    await svc.setMode('live');
    expect(svc.get().mode).toBe('live');
    await svc.setMode('off');
    expect(svc.get().mode).toBe('off');
  });

  it('hands out copies: changing what get() returns does not change the settings', () => {
    const { svc } = make();
    const s = svc.get();
    s.trader.minNetBps = 999;
    s.scanner.feeBps.binance = 0;
    expect(svc.get().trader.minNetBps).toBe(8);
    expect(svc.get().scanner.feeBps.binance).toBe(10);
  });
});
