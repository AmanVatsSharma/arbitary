import {
  dayOf, daysBetween, feeUsdOf, isDay, pairsOf, startOfDay, statusGroup, summarizeDays, toHistoryOrder,
  type LedgerFillRow, type LedgerOrderRow,
} from './summary';

const T = Date.parse('2026-10-13T10:00:00.000Z');

const row = (over: Partial<LedgerOrderRow> = {}): LedgerOrderRow => ({
  id: 'ord_1', exchange: 'mexc', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.00006, price: null, status: 'filled',
  filledSize: 0.00006, avgFillPrice: 83570.84, notionalUsd: 5.0142504, createdAt: T, updatedAt: T + 300, exchangeOrderId: 'X1',
  reason: null, source: null, pairId: null, ...over,
});

const fill = (over: Partial<LedgerFillRow> = {}): LedgerFillRow => ({
  id: 'f1', orderId: 'ord_1', filledAt: T + 300, price: 83570.84, size: 0.00006, fee: 0.0025071252, feeAsset: 'USDT', ...over,
});

describe('days', () => {
  it('names a UTC day, and gives its start', () => {
    expect(dayOf(Date.parse('2026-10-13T23:59:59.999Z'))).toBe('2026-10-13');
    expect(dayOf(Date.parse('2026-10-14T00:00:00.000Z'))).toBe('2026-10-14');
    expect(startOfDay('2026-10-13')).toBe(Date.parse('2026-10-13T00:00:00.000Z'));
  });

  it('accepts only real calendar days', () => {
    expect(isDay('2026-10-13')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('13-10-2026')).toBe(false);
    expect(isDay('2026-10-13T00:00')).toBe(false);
    expect(isDay('')).toBe(false);
  });

  it('lists every day from one to another, oldest first, and refuses a backwards or huge range', () => {
    expect(daysBetween('2026-10-11', '2026-10-13')).toEqual(['2026-10-11', '2026-10-12', '2026-10-13']);
    expect(daysBetween('2026-10-13', '2026-10-13')).toEqual(['2026-10-13']);
    expect(daysBetween('2026-10-13', '2026-10-11')).toEqual([]);
    expect(daysBetween('2020-01-01', '2026-10-13').length).toBe(0);
  });
});

describe('statusGroup', () => {
  it('puts every ledger status in the group the page filters by', () => {
    expect(statusGroup('filled')).toBe('filled');
    for (const s of ['pending', 'submitted', 'open', 'partially_filled'] as const) expect(statusGroup(s)).toBe('open');
    expect(statusGroup('cancelled')).toBe('cancelled');
    expect(statusGroup('failed')).toBe('failed');
    expect(statusGroup('unknown')).toBe('unconfirmed');
  });
});

describe('feeUsdOf', () => {
  it('takes a fee paid in a dollar coin as it is', () => {
    expect(feeUsdOf(0.0025, 'USDT', 83570, 'BTC')).toBe(0.0025);
    expect(feeUsdOf(1, 'usdc', 1, 'BTC')).toBe(1);
  });

  it('converts a fee paid in the coin traded at the price it traded at', () => {
    expect(feeUsdOf(0.0000001, 'BTC', 80000, 'BTC')).toBeCloseTo(0.008, 12);
  });

  it('says nothing for a fee paid in some other coin (an exchange token), and nothing is owed for a zero fee', () => {
    expect(feeUsdOf(0.5, 'BGB', 1, 'BTC')).toBeNull();
    expect(feeUsdOf(0.5, null, 1, 'BTC')).toBeNull();
    expect(feeUsdOf(0, 'BGB', 1, 'BTC')).toBe(0);
  });
});

describe('toHistoryOrder', () => {
  it('carries the order, its fills and the fee in USD, and calls a manual order manual', () => {
    const o = toHistoryOrder(row(), [fill()]);
    expect(o).toMatchObject({
      id: 'ord_1', at: T, exchange: 'mexc', symbol: 'BTCUSDT', side: 'buy', type: 'market', status: 'filled', filledSize: 0.00006,
      avgFillPrice: 83570.84, source: 'manual', pairId: null, exchangeOrderId: 'X1', reason: null, stale: false,
    });
    expect(o.filledUsd).toBeCloseTo(0.00006 * 83570.84, 9);
    expect(o.feeUsd).toBeCloseTo(0.0025071252, 12);
    expect(o.fills).toEqual([{ id: 'f1', orderId: 'ord_1', at: T + 300, price: 83570.84, size: 0.00006, fee: 0.0025071252, feeAsset: 'USDT', feeUsd: 0.0025071252 }]);
  });

  it('has no fee figure without fills, and sums only the fees it could convert', () => {
    expect(toHistoryOrder(row({ status: 'cancelled', filledSize: 0, avgFillPrice: null }), []).feeUsd).toBeNull();
    const o = toHistoryOrder(row(), [fill(), fill({ id: 'f2', feeAsset: 'BGB', fee: 3 })]);
    expect(o.feeUsd).toBeCloseTo(0.0025071252, 12);
  });

  it('marks an order that is still working or unconfirmed as possibly out of date', () => {
    for (const status of ['pending', 'submitted', 'open', 'partially_filled', 'unknown'] as const) expect(toHistoryOrder(row({ status }), []).stale).toBe(true);
    for (const status of ['filled', 'cancelled', 'failed'] as const) expect(toHistoryOrder(row({ status }), []).stale).toBe(false);
  });

  it('keeps a recorded source, reason and pair, and falls back to manual for anything else', () => {
    expect(toHistoryOrder(row({ source: 'trader', pairId: 'pair_9', reason: 'x' }), [])).toMatchObject({ source: 'trader', pairId: 'pair_9', reason: 'x' });
    expect(toHistoryOrder(row({ source: 'odd' }), []).source).toBe('manual');
  });
});

describe('pairsOf', () => {
  const buy = row({ id: 'b', exchange: 'okx', side: 'buy', pairId: 'pair_1', source: 'trader', createdAt: T, filledSize: 0.001, avgFillPrice: 60000 });
  const sell = row({ id: 's', exchange: 'mexc', side: 'sell', pairId: 'pair_1', source: 'trader', createdAt: T + 50, filledSize: 0.001, avgFillPrice: 60120 });
  const fb = fill({ id: 'fb', orderId: 'b', price: 60000, size: 0.001, fee: 0.06, feeAsset: 'USDT' });
  const fs = fill({ id: 'fs', orderId: 's', price: 60120, size: 0.001, fee: 0.03, feeAsset: 'USDT' });
  const hist = (rows: LedgerOrderRow[], fills: LedgerFillRow[]) => rows.map((r) => toHistoryOrder(r, fills.filter((f) => f.orderId === r.id)));

  it('works out a completed pair: gross, fees, net, and which exchange bought and sold', () => {
    const [p] = pairsOf(hist([buy, sell], [fb, fs]));
    expect(p).toMatchObject({ id: 'pair_1', at: T, symbol: 'BTCUSDT', buyExchange: 'okx', sellExchange: 'mexc', buyQty: 0.001, sellQty: 0.001, status: 'complete', source: 'trader', orderIds: ['b', 's'] });
    expect(p.buyUsd).toBeCloseTo(60, 9);
    expect(p.sellUsd).toBeCloseTo(60.12, 9);
    expect(p.grossUsd).toBeCloseTo(0.12, 9);
    expect(p.feesUsd).toBeCloseTo(0.09, 9);
    expect(p.netUsd).toBeCloseTo(0.03, 9);
    expect(p.exposedQty).toBe(0);
  });

  it('calls a pair exposed when one side filled and the other did not, and does not call that a result', () => {
    const failedSell = row({ id: 's', exchange: 'mexc', side: 'sell', pairId: 'pair_1', status: 'failed', filledSize: 0, avgFillPrice: null, createdAt: T + 50 });
    const [p] = pairsOf(hist([buy, failedSell], [fb]));
    expect(p.status).toBe('exposed');
    expect(p.exposedQty).toBeCloseTo(0.001, 12);
    expect(p.buyExchange).toBe('okx');
    expect(p.sellExchange).toBe('mexc');
  });

  it('counts the automatic closing order as part of the same pair, which then completes', () => {
    const failedSell = row({ id: 's', exchange: 'mexc', side: 'sell', pairId: 'pair_1', status: 'failed', filledSize: 0, avgFillPrice: null, createdAt: T + 50 });
    const close = row({ id: 'c', exchange: 'okx', side: 'sell', pairId: 'pair_1', createdAt: T + 900, filledSize: 0.001, avgFillPrice: 59990 });
    const fc = fill({ id: 'fc', orderId: 'c', price: 59990, size: 0.001, fee: 0.06, feeAsset: 'USDT' });
    const [p] = pairsOf(hist([buy, failedSell, close], [fb, fc]));
    expect(p.status).toBe('complete');
    expect(p.sellExchange).toBe('mexc'); // the leg that was meant to sell, even though the closing order did the selling
    expect(p.netUsd).toBeCloseTo(59.99 - 60 - 0.12, 9);
  });

  it('is failed when nothing filled, and open while any leg is unconfirmed or still working', () => {
    const f1 = row({ id: 'b', side: 'buy', pairId: 'pair_2', status: 'failed', filledSize: 0, avgFillPrice: null });
    const f2 = row({ id: 's', side: 'sell', pairId: 'pair_2', status: 'failed', filledSize: 0, avgFillPrice: null });
    expect(pairsOf(hist([f1, f2], []))[0].status).toBe('failed');
    const u = row({ id: 's', side: 'sell', pairId: 'pair_1', status: 'unknown', filledSize: 0, avgFillPrice: null });
    expect(pairsOf(hist([buy, u], [fb]))[0].status).toBe('open');
  });

  it('treats a few cents of leftover as dust, not exposure', () => {
    const sellSlightlyLess = row({ id: 's', side: 'sell', exchange: 'mexc', pairId: 'pair_1', filledSize: 0.0009995, avgFillPrice: 60120 });
    const fsl = fill({ id: 'fs', orderId: 's', price: 60120, size: 0.0009995, fee: 0.03, feeAsset: 'USDT' });
    expect(pairsOf(hist([buy, sellSlightlyLess], [fb, fsl]))[0].status).toBe('complete');
  });

  it('ignores orders without a pair and lists the newest pair first', () => {
    const lone = row({ id: 'lone', pairId: null });
    const later = (id: string, at: number, pairId: string) => [
      row({ id: `${id}b`, side: 'buy', pairId, createdAt: at }),
      row({ id: `${id}s`, side: 'sell', pairId, createdAt: at + 1 }),
    ];
    const list = pairsOf(hist([lone, ...later('a', T, 'pair_a'), ...later('b', T + 5000, 'pair_b')], []));
    expect(list.map((p) => p.id)).toEqual(['pair_b', 'pair_a']);
  });
});

describe('summarizeDays', () => {
  const orders = [
    toHistoryOrder(row({ id: 'a', side: 'buy', createdAt: T, filledSize: 0.001, avgFillPrice: 60000 }), [fill({ id: 'fa', orderId: 'a', price: 60000, size: 0.001, fee: 0.06 })]),
    toHistoryOrder(row({ id: 'b', side: 'sell', createdAt: T + 1000, filledSize: 0.001, avgFillPrice: 60100 }), [fill({ id: 'fb', orderId: 'b', price: 60100, size: 0.001, fee: 0.03, feeAsset: 'BGB' })]),
    toHistoryOrder(row({ id: 'c', status: 'cancelled', filledSize: 0, avgFillPrice: null, createdAt: T + 2000 }), []),
    toHistoryOrder(row({ id: 'd', status: 'failed', filledSize: 0, avgFillPrice: null, createdAt: T + 3000 }), []),
    toHistoryOrder(row({ id: 'e', status: 'submitted', filledSize: 0, avgFillPrice: null, type: 'limit', price: 79000, createdAt: T + 4000 }), []),
    toHistoryOrder(row({ id: 'f', status: 'unknown', filledSize: 0, avgFillPrice: null, createdAt: T + 5000 }), []),
    toHistoryOrder(row({ id: 'g', createdAt: Date.parse('2026-10-12T23:00:00Z'), filledSize: 0.002, avgFillPrice: 50000 }), []),
  ];

  it('counts orders by state for each day, with the USD bought and sold and the fees', () => {
    const [d12, d13] = summarizeDays(orders, [], ['2026-10-12', '2026-10-13']);
    expect(d13).toMatchObject({ day: '2026-10-13', orders: 6, filled: 2, cancelled: 1, failed: 1, open: 1, unconfirmed: 1 });
    expect(d13.buyUsd).toBeCloseTo(60, 9);
    expect(d13.sellUsd).toBeCloseTo(60.1, 9);
    expect(d13.feesUsd).toBeCloseTo(0.06, 9);
    expect(d13.feesComplete).toBe(false); // one fee was paid in a token that cannot be converted
    expect(d12).toMatchObject({ day: '2026-10-12', orders: 1, filled: 1, pairs: 0, pairsNetUsd: 0 });
    expect(d12.buyUsd).toBeCloseTo(100, 9);
    expect(d12.feesComplete).toBe(true);
  });

  it('includes a day with nothing in it, as zeros', () => {
    expect(summarizeDays([], [], ['2026-10-01'])).toEqual([
      { day: '2026-10-01', orders: 0, filled: 0, open: 0, cancelled: 0, failed: 0, unconfirmed: 0, buyUsd: 0, sellUsd: 0, feesUsd: 0, feesComplete: true, pairs: 0, pairsNetUsd: 0 },
    ]);
  });

  it('adds the pairs of each day, and only completed pairs count toward the net', () => {
    const mk = (id: string, pairId: string, at: number, sellFilled: number) => [
      toHistoryOrder(row({ id: `${id}b`, side: 'buy', pairId, createdAt: at, filledSize: 1, avgFillPrice: 100 }), [fill({ id: `${id}fb`, orderId: `${id}b`, price: 100, size: 1, fee: 0.1 })]),
      toHistoryOrder(row({ id: `${id}s`, side: 'sell', pairId, createdAt: at + 1, filledSize: sellFilled, avgFillPrice: 101, status: sellFilled > 0 ? 'filled' : 'failed' }), sellFilled > 0 ? [fill({ id: `${id}fs`, orderId: `${id}s`, price: 101, size: sellFilled, fee: 0.1 })] : []),
    ];
    const rows = [...mk('x', 'pair_x', T, 1), ...mk('y', 'pair_y', T + 10, 0)];
    const pairs = pairsOf(rows);
    const [d] = summarizeDays(rows, pairs, ['2026-10-13']);
    expect(d.pairs).toBe(2);
    expect(d.pairsNetUsd).toBeCloseTo(101 - 100 - 0.2, 9);
  });
});
