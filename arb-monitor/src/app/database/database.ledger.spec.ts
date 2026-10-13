import { DatabaseService, DatabaseUnavailableError } from './database.service';

function serviceWithPool(query: jest.Mock | null) {
  const svc = new DatabaseService();
  (svc as unknown as { pool: unknown }).pool = query ? { query } : null;
  (svc as unknown as { ready: boolean }).ready = query !== null;
  return svc;
}

describe('DatabaseService order ledger (history)', () => {
  const T = new Date('2026-10-13T10:00:00.000Z');
  const dbRow = (over: Record<string, unknown> = {}) => ({
    id: 'ord_1', exchange: 'mexc', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: '0.00006', price: null, status: 'filled',
    filled_size: '0.00006', avg_fill_price: '83570.84', notional_usd: '5.0142504', created_at: T, updated_at: new Date(T.getTime() + 300),
    exchange_order_id: 'X1', reason: null, source: 'manual', pair_id: null, ...over,
  });

  it('saveOrder stores the exchange order id, the reason, where it came from and its pair, and keeps earlier ones on conflict', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [] });
    await serviceWithPool(q).saveOrder({
      id: 'o1', exchange: 'okx', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.001, status: 'filled',
      exchangeOrderId: 'EX9', reason: 'a note', source: 'trader', pairId: 'pair_1',
    });
    const [sql, params] = q.mock.calls[0];
    for (const col of ['exchange_order_id', 'reason', 'source', 'pair_id']) expect(sql).toContain(col);
    expect(sql).toMatch(/COALESCE\(EXCLUDED\.exchange_order_id, arb_orders\.exchange_order_id\)/);
    expect(sql).toMatch(/COALESCE\(EXCLUDED\.reason, arb_orders\.reason\)/);
    expect(params).toEqual(expect.arrayContaining(['EX9', 'a note', 'trader', 'pair_1']));
  });

  it('dailyNotionalSince does not count an order that was cancelled without filling: it used nothing', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [{ total: '1' }] });
    await serviceWithPool(q).dailyNotionalSince(new Date());
    expect(q.mock.calls[0][0]).toMatch(/status <> 'failed'/);
    expect(q.mock.calls[0][0]).toMatch(/NOT \(status = 'cancelled' AND COALESCE\(filled_size, 0\) = 0\)/);
  });

  it('queryLedgerOrders reads one page and the total for a day range, newest first, with every filter as a parameter', async () => {
    const q = jest.fn().mockResolvedValueOnce({ rows: [{ n: 7 }] }).mockResolvedValueOnce({ rows: [dbRow()] });
    const out = await serviceWithPool(q).queryLedgerOrders({
      fromMs: Date.parse('2026-10-13T00:00:00Z'), toMs: Date.parse('2026-10-14T00:00:00Z'),
      exchange: 'mexc', statusGroup: 'filled', side: 'buy', symbol: 'BTC', source: 'manual', limit: 50, offset: 100,
    });
    expect(out.total).toBe(7);
    expect(out.rows).toEqual([
      {
        id: 'ord_1', exchange: 'mexc', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.00006, price: null, status: 'filled', filledSize: 0.00006,
        avgFillPrice: 83570.84, notionalUsd: 5.0142504, createdAt: T.getTime(), updatedAt: T.getTime() + 300, exchangeOrderId: 'X1', reason: null,
        source: 'manual', pairId: null,
      },
    ]);
    const [countSql, countParams] = q.mock.calls[0];
    const [pageSql, pageParams] = q.mock.calls[1];
    expect(countSql).toMatch(/COUNT\(\*\)/);
    expect(pageSql).toMatch(/ORDER BY created_at DESC, id DESC/);
    expect(pageSql).toMatch(/LIMIT \$\d+ OFFSET \$\d+/);
    for (const sql of [countSql, pageSql]) {
      expect(sql).toMatch(/created_at >= \$1 AND created_at < \$2/);
      expect(sql).not.toContain('mexc'); // values are parameters, never in the text
      expect(sql).not.toContain('BTC');
    }
    expect(countParams.slice(0, 2)).toEqual([new Date('2026-10-13T00:00:00Z'), new Date('2026-10-14T00:00:00Z')]);
    expect(countParams).toEqual(expect.arrayContaining(['mexc', 'buy', 'manual']));
    expect(JSON.stringify(countParams)).toContain('filled');
    expect(pageParams.slice(-2)).toEqual([50, 100]);
  });

  it('queryLedgerOrders turns the open group into every working status, and the unconfirmed group into unknown', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [{ n: 0 }] });
    await serviceWithPool(q).queryLedgerOrders({ fromMs: 0, toMs: 1, statusGroup: 'open', limit: 10, offset: 0 });
    expect(q.mock.calls[0][1]).toContainEqual(['pending', 'submitted', 'open', 'partially_filled']);
    await serviceWithPool(q).queryLedgerOrders({ fromMs: 0, toMs: 1, statusGroup: 'unconfirmed', limit: 10, offset: 0 });
    expect(q.mock.calls[2][1]).toContainEqual(['unknown']);
  });

  it('queryLedgerOrders fails when the database is down: an empty history must never look like no history', async () => {
    await expect(serviceWithPool(null).queryLedgerOrders({ fromMs: 0, toMs: 1, limit: 10, offset: 0 })).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it('queryPairOrders reads every order of every pair that has an order in the range, so a closing order placed later is not lost', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [dbRow({ pair_id: 'pair_1' })] });
    const rows = await serviceWithPool(q).queryPairOrders(1_700_000_000_000, 1_700_086_400_000);
    expect(rows[0].pairId).toBe('pair_1');
    expect(q.mock.calls[0][0]).toMatch(/pair_id IN \(SELECT pair_id FROM arb_orders WHERE pair_id IS NOT NULL AND created_at >= \$1 AND created_at < \$2\)/);
  });

  it('loadLedgerFills reads the fills of the given orders only, and nothing for an empty list', async () => {
    const q = jest.fn().mockResolvedValue({
      rows: [{ id: 'f1', order_id: 'ord_1', filled_at: T, price: '83570.84', size: '0.00006', fee: '0.0025', fee_asset: 'USDT' }],
    });
    const svc = serviceWithPool(q);
    expect(await svc.loadLedgerFills(['ord_1'])).toEqual([{ id: 'f1', orderId: 'ord_1', filledAt: T.getTime(), price: 83570.84, size: 0.00006, fee: 0.0025, feeAsset: 'USDT' }]);
    expect(q.mock.calls[0][0]).toMatch(/order_id = ANY\(\$1\)/);
    expect(await svc.loadLedgerFills([])).toEqual([]);
    expect(q).toHaveBeenCalledTimes(1);
  });

  it('openLedgerOrders lists the orders that may still be working or unconfirmed, recent first', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [dbRow({ status: 'submitted' })] });
    const rows = await serviceWithPool(q).openLedgerOrders(1_700_000_000_000, 40);
    expect(rows[0].status).toBe('submitted');
    expect(q.mock.calls[0][0]).toMatch(/status IN \('pending','submitted','open','partially_filled','unknown'\)/);
    expect(q.mock.calls[0][1]).toEqual([new Date(1_700_000_000_000), 40]);
  });

  it('updateLedgerOrder changes the state, filled size and average price of one order', async () => {
    const q = jest.fn().mockResolvedValue({ rowCount: 1, rows: [] });
    await serviceWithPool(q).updateLedgerOrder('ord_1', { status: 'filled', filledSize: 0.00006, avgFillPrice: 83000 });
    expect(q.mock.calls[0][0]).toMatch(/UPDATE arb_orders SET status = \$2, filled_size = \$3, avg_fill_price = COALESCE\(\$4, avg_fill_price\), updated_at = now\(\) WHERE id = \$1/);
    expect(q.mock.calls[0][1]).toEqual(['ord_1', 'filled', 0.00006, 83000]);
  });

  it('markOrderCancelled marks only a still-open order of that exchange, found by the exchange id, and says how many it changed', async () => {
    const q = jest.fn().mockResolvedValue({ rowCount: 1, rows: [] });
    expect(await serviceWithPool(q).markOrderCancelled('mexc', 'C02__1')).toBe(1);
    expect(q.mock.calls[0][0]).toMatch(/WHERE exchange = \$1 AND exchange_order_id = \$2 AND status IN \('pending','submitted','open','partially_filled','unknown'\)/);
    expect(q.mock.calls[0][1]).toEqual(['mexc', 'C02__1']);
  });

  it('the ledger writes do nothing, without an error, when the database is unavailable (the exchange is the authority)', async () => {
    const svc = serviceWithPool(null);
    await expect(svc.updateLedgerOrder('o', { status: 'filled', filledSize: 1 })).resolves.toBeUndefined();
    expect(await svc.markOrderCancelled('mexc', 'x')).toBe(0);
    expect(await svc.loadLedgerFills(['o'])).toEqual([]);
    expect(await svc.openLedgerOrders(0, 10)).toEqual([]);
  });
});
