import { DatabaseService, DatabaseUnavailableError } from './database.service';

function serviceWithPool(query: jest.Mock | null) {
  const svc = new DatabaseService();
  (svc as unknown as { pool: unknown }).pool = query ? { query } : null;
  (svc as unknown as { ready: boolean }).ready = query !== null;
  return svc;
}

describe('DatabaseService (ledger + strict queries)', () => {
  it('queryStrict throws DatabaseUnavailableError when there is no pool', async () => {
    await expect(serviceWithPool(null).queryStrict('select 1')).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it('queryStrict propagates query errors instead of swallowing them', async () => {
    const svc = serviceWithPool(jest.fn().mockRejectedValue(new Error('boom')));
    await expect(svc.queryStrict('select 1')).rejects.toThrow('boom');
  });

  it('dailyNotionalSince sums non-failed orders since the given time', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [{ total: '412.5' }] });
    const since = new Date('2026-10-03T00:00:00Z');
    expect(await serviceWithPool(q).dailyNotionalSince(since)).toBe(412.5);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/SUM\(notional_usd\)/);
    expect(sql).toMatch(/status <> 'failed'/);
    expect(params).toEqual([since]);
  });

  it('dailyNotionalSince fails closed when the database is down', async () => {
    await expect(serviceWithPool(null).dailyNotionalSince(new Date())).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it('orderStatusCounts maps the ledger counts', async () => {
    const q = jest.fn().mockResolvedValue({
      rows: [{ placed: 5, filled: 3, cancelled: 1, failed: 2, first_at: new Date('2026-10-01T10:00:00Z') }],
    });
    expect(await serviceWithPool(q).orderStatusCounts()).toEqual({
      placed: 5, filled: 3, cancelled: 1, failed: 2, firstAt: '2026-10-01T10:00:00.000Z',
    });
  });

  it('orderStatusCounts returns zeros and a null start when there is no ledger', async () => {
    expect(await serviceWithPool(null).orderStatusCounts()).toEqual({
      placed: 0, filled: 0, cancelled: 0, failed: 0, firstAt: null,
    });
  });

  it('saveOrder stores the notional and keeps an existing one on conflict', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [] });
    await serviceWithPool(q).saveOrder({
      id: 'o1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002,
      status: 'filled', notionalUsd: 120,
    });
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/notional_usd/);
    expect(sql).toMatch(/COALESCE\(EXCLUDED\.notional_usd, arb_orders\.notional_usd\)/);
    expect(params).toContain(120);
  });
});

describe('DatabaseService.openOrderSymbols', () => {
  it('lists the distinct markets of this exchange that still have an unfinished order, recent ones only', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [{ symbol: 'ETHUSDT' }, { symbol: 'SOLUSDT' }] });
    expect(await serviceWithPool(q).openOrderSymbols('mexc')).toEqual(['ETHUSDT', 'SOLUSDT']);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/SELECT DISTINCT symbol FROM arb_orders/);
    expect(sql).toMatch(/exchange = \$1/);
    expect(sql).toMatch(/status IN \('pending','submitted','open','partially_filled','unknown'\)/);
    expect(sql).toMatch(/LIMIT 20/);
    expect(params).toEqual(['mexc', '7']);
  });

  it('asks for the number of days it was given', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [] });
    await serviceWithPool(q).openOrderSymbols('binance', 3);
    expect(q.mock.calls[0][1]).toEqual(['binance', '3']);
  });

  it('returns an empty list, not an error, when the database is unavailable (history is best-effort)', async () => {
    expect(await serviceWithPool(null).openOrderSymbols('binance')).toEqual([]);
  });
});
