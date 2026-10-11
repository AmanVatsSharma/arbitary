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

describe('DatabaseService trader trades and data management', () => {
  const trade = {
    id: 'tr1', mode: 'live' as const, at: 1_791_000_000_000, symbol: 'XYZUSDT', buyExchange: 'kucoin' as const, sellExchange: 'mexc' as const, qty: 5, notionalUsd: 500,
    expectedNetBps: 38.9, expectedProfitUsd: 1.9, realizedProfitUsd: 1.7, status: 'filled_both' as const, latencyMs: 640, buyOrderId: 'o1', sellOrderId: 'o2', note: null,
  };

  it('saveTrade stores one row and updates it if the same id is saved again', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [] });
    await serviceWithPool(q).saveTrade(trade);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_bot_trades/);
    expect(sql).toMatch(/ON CONFLICT \(id\) DO UPDATE/);
    expect(params[0]).toBe('tr1');
    expect(params).toHaveLength(16);
  });

  it('saveTrade does nothing, without an error, when the database is unavailable', async () => {
    await expect(serviceWithPool(null).saveTrade(trade)).resolves.toBeUndefined();
  });

  it('loadTrades returns the newest first since a time, optionally for one mode, with null kept as null', async () => {
    const q = jest.fn().mockResolvedValue({
      rows: [{
        id: 'tr1', mode: 'live', at: '1791000000000', symbol: 'XYZUSDT', buy_exchange: 'kucoin', sell_exchange: 'mexc', qty: '5', notional_usd: '500',
        expected_net_bps: '38.9', expected_profit_usd: '1.9', realized_profit_usd: null, status: 'exposed_dust', latency_ms: null, buy_order_id: 'o1', sell_order_id: null, note: 'dust',
      }],
    });
    const [t] = await serviceWithPool(q).loadTrades(0, 100, 'live');
    expect(t).toMatchObject({ id: 'tr1', at: 1_791_000_000_000, qty: 5, notionalUsd: 500, realizedProfitUsd: null, latencyMs: null, sellOrderId: null, note: 'dust' });
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/FROM arb_bot_trades/);
    expect(sql).toMatch(/ORDER BY at DESC/);
    expect(sql).toMatch(/mode = \$3/);
    expect(params).toEqual([0, 100, 'live']);
    await serviceWithPool(q).loadTrades(0, 10);
    expect(q.mock.calls[1][1]).toEqual([0, 10]);
    expect(await serviceWithPool(null).loadTrades(0, 10)).toEqual([]);
  });

  it('tradeSummary groups by mode and by symbol', async () => {
    const q = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ mode: 'dry_run', trades: 4, wins: 3, profit: '1.2', avg_latency: null }, { mode: 'live', trades: 2, wins: 1, profit: '-0.4', avg_latency: '512.5' }] })
      .mockResolvedValueOnce({ rows: [{ symbol: 'XYZUSDT', mode: 'dry_run', trades: 4, profit: '1.2' }] });
    const s = await serviceWithPool(q).tradeSummary(0, 24);
    expect(s).toEqual({
      windowHours: 24,
      rows: [
        { mode: 'dry_run', trades: 4, wins: 3, profitUsd: 1.2, feesAssumedUsd: null, avgLatencyMs: null },
        { mode: 'live', trades: 2, wins: 1, profitUsd: -0.4, feesAssumedUsd: null, avgLatencyMs: 512.5 },
      ],
      bySymbol: [{ symbol: 'XYZUSDT', mode: 'dry_run', trades: 4, profitUsd: 1.2 }],
    });
    expect(await serviceWithPool(null).tradeSummary(0, 24)).toEqual({ windowHours: 24, rows: [], bySymbol: [] });
  });

  it('dataStats reports rows, the oldest and newest time and the size of each table', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [{ n: 19, oldest: '1791000000000', newest: '1791000600000', bytes: '16384' }] });
    const s = await serviceWithPool(q).dataStats();
    expect(s.tables.map((t) => t.table)).toEqual(['arb_shadow', 'arb_bot_trades']);
    expect(s.tables[0]).toEqual({ table: 'arb_shadow', label: 'Gaps the scanner saw', rows: 19, oldestAt: 1_791_000_000_000, newestAt: 1_791_000_600_000, bytes: 16384 });
    expect(q.mock.calls[0][0]).toMatch(/pg_total_relation_size\('arb_shadow'\)/);
  });

  it('dataStats shows an empty table as zero rows with no times', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [{ n: 0, oldest: null, newest: null, bytes: '8192' }] });
    expect((await serviceWithPool(q).dataStats()).tables[1]).toMatchObject({ rows: 0, oldestAt: null, newestAt: null });
  });

  it('pruneOlderThan deletes only from the two history tables, by their time column, and says how many rows went', async () => {
    const q = jest.fn().mockResolvedValue({ rowCount: 7, rows: [] });
    expect(await serviceWithPool(q).pruneOlderThan('arb_shadow', 1_700_000_000_000)).toBe(7);
    expect(q.mock.calls[0][0]).toMatch(/DELETE FROM arb_shadow WHERE closed_at < \$1/);
    expect(await serviceWithPool(q).pruneOlderThan('arb_bot_trades', 5)).toBe(7);
    expect(q.mock.calls[1][0]).toMatch(/DELETE FROM arb_bot_trades WHERE at < \$1/);
    await expect(serviceWithPool(q).pruneOlderThan('arb_orders' as never, 5)).rejects.toThrow(/not a history table/);
  });

  it('pruneOlderThan fails when the database is unavailable, so a delete is never silently skipped', async () => {
    await expect(serviceWithPool(null).pruneOlderThan('arb_shadow', 5)).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });
});
