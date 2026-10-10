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

describe('DatabaseService shadow records (what the arbitrage scanner saw; never trades)', () => {
  const record = {
    id: 'sh1', symbol: 'XYZUSDT', buyExchange: 'kucoin' as const, sellExchange: 'mexc' as const, openedAt: 1_791_000_000_000, lastSeenAt: 1_791_000_003_000,
    closedAt: 1_791_000_006_000, lifetimeMs: 3000, scans: 2, netBpsAtOpen: 4.2, peakNetBps: 6.1, buyAskAtOpen: 99.95, sellBidAtOpen: 100.5,
    sizedQty: 5, sizedNotionalUsd: 500, expectedProfitUsd: 1.9, buyRttMs: 140, sellRttMs: 13,
  };

  it('saveShadow inserts one row and ignores a record it already has', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [] });
    await serviceWithPool(q).saveShadow(record);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_shadow/);
    expect(sql).toMatch(/ON CONFLICT \(id\) DO NOTHING/);
    expect(params[0]).toBe('sh1');
    expect(params).toContain('kucoin');
    expect(params).toContain(1_791_000_000_000); // opened_at is stored as epoch ms, no timezone guessing
    expect(params).toHaveLength(18);
  });

  it('saveShadow does nothing, without an error, when the database is unavailable', async () => {
    await expect(serviceWithPool(null).saveShadow(record)).resolves.toBeUndefined();
  });

  it('loadShadow returns the newest closed records since a time, as the scanner types them', async () => {
    const q = jest.fn().mockResolvedValue({
      rows: [{
        id: 'sh1', symbol: 'XYZUSDT', buy_exchange: 'kucoin', sell_exchange: 'mexc', opened_at: '1791000000000', last_seen_at: '1791000003000',
        closed_at: '1791000006000', lifetime_ms: '3000', scans: 2, net_bps_open: '4.2', peak_net_bps: '6.1', buy_ask_open: '99.95', sell_bid_open: '100.5',
        sized_qty: '5', sized_notional_usd: '500', expected_profit_usd: '1.9', buy_rtt_ms: 140, sell_rtt_ms: 13,
      }],
    });
    const out = await serviceWithPool(q).loadShadow(1_790_000_000_000, 500);
    expect(out).toEqual([record]);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/FROM arb_shadow/);
    expect(sql).toMatch(/closed_at >= \$1/);
    expect(sql).toMatch(/ORDER BY closed_at DESC/);
    expect(params).toEqual([1_790_000_000_000, 500]);
  });

  it('loadShadow keeps missing sizing and delays as null, not 0', async () => {
    const q = jest.fn().mockResolvedValue({
      rows: [{
        id: 'sh2', symbol: 'A', buy_exchange: 'okx', sell_exchange: 'binance', opened_at: '1', last_seen_at: '1', closed_at: '2', lifetime_ms: '0', scans: 1,
        net_bps_open: '1', peak_net_bps: '1', buy_ask_open: '1', sell_bid_open: '1', sized_qty: null, sized_notional_usd: null, expected_profit_usd: null, buy_rtt_ms: null, sell_rtt_ms: null,
      }],
    });
    const [r] = await serviceWithPool(q).loadShadow(0, 10);
    expect(r).toMatchObject({ sizedQty: null, sizedNotionalUsd: null, expectedProfitUsd: null, buyRttMs: null, sellRttMs: null });
  });

  it('loadShadow returns an empty list when the database is unavailable', async () => {
    expect(await serviceWithPool(null).loadShadow(0, 10)).toEqual([]);
  });
});
