import { ordersCsv } from './csv';
import { HistoryService } from './history.service';
import type { LedgerFillRow, LedgerOrderRow } from './summary';
import { toHistoryOrder } from './summary';
import { VenueRegistry } from '../execution/venues/venue-registry';

const NOW = Date.parse('2026-10-13T12:00:00.000Z');
const DAY = 86_400_000;
const T = Date.parse('2026-10-13T10:00:00.000Z');

const row = (over: Partial<LedgerOrderRow> = {}): LedgerOrderRow => ({
  id: 'ord_1', exchange: 'mexc', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.00006, price: null, status: 'filled', filledSize: 0.00006,
  avgFillPrice: 83570.84, notionalUsd: 5.01, createdAt: T, updatedAt: T + 300, exchangeOrderId: 'X1', reason: null, source: 'manual', pairId: null, ...over,
});
const fill = (over: Partial<LedgerFillRow> = {}): LedgerFillRow => ({ id: 'f1', orderId: 'ord_1', filledAt: T + 300, price: 83570.84, size: 0.00006, fee: 0.0025, feeAsset: 'USDT', ...over });

function venueDouble(id: string, over: Record<string, unknown> = {}) {
  return { id, label: id, isConfigured: true, getOrder: jest.fn(async () => null), ...over };
}

function make(opts: { orders?: LedgerOrderRow[]; fills?: LedgerFillRow[]; pairOrders?: LedgerOrderRow[]; open?: LedgerOrderRow[]; venues?: Array<ReturnType<typeof venueDouble>> } = {}) {
  const db = {
    queryLedgerOrders: jest.fn(async (_q: unknown) => ({ rows: opts.orders ?? [], total: (opts.orders ?? []).length })),
    queryPairOrders: jest.fn(async (_a: number, _b: number) => opts.pairOrders ?? []),
    loadLedgerFills: jest.fn(async (ids: string[]) => (opts.fills ?? []).filter((f) => ids.includes(f.orderId))),
    openLedgerOrders: jest.fn(async (_since: number, _limit: number) => opts.open ?? []),
    updateLedgerOrder: jest.fn(async (_id: string, _u: unknown) => undefined),
  };
  const venues = opts.venues ?? [venueDouble('mexc')];
  const registry = new VenueRegistry(venues as never, ['mexc', 'okx']);
  const svc = new HistoryService(db as never, registry, () => NOW);
  return { svc, db, venues };
}

describe('HistoryService.orders', () => {
  it('asks for the UTC days as a time range, passes every filter on, and returns the orders with their fills and fees', async () => {
    const { svc, db } = make({ orders: [row()], fills: [fill()] });
    const page = await svc.orders({ from: '2026-10-12', to: '2026-10-13', exchange: 'mexc', statusGroup: 'filled', side: 'buy', symbol: 'BTC', source: 'manual', limit: 50, offset: 10 });
    expect(db.queryLedgerOrders).toHaveBeenCalledWith({
      fromMs: Date.parse('2026-10-12T00:00:00Z'), toMs: Date.parse('2026-10-14T00:00:00Z'),
      exchange: 'mexc', statusGroup: 'filled', side: 'buy', symbol: 'BTC', source: 'manual', limit: 50, offset: 10,
    });
    expect(page).toMatchObject({ from: '2026-10-12', to: '2026-10-13', total: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: 'ord_1', exchange: 'mexc', status: 'filled', feeUsd: 0.0025 });
    expect(page.items[0].fills).toHaveLength(1);
    expect(db.loadLedgerFills).toHaveBeenCalledWith(['ord_1']);
  });
});

describe('HistoryService.days', () => {
  it('summarises every day of the last N, newest first, including a day with nothing', async () => {
    const orders = [row({ id: 'a', createdAt: T }), row({ id: 'b', createdAt: T - 2 * DAY, side: 'sell' })];
    const { svc, db } = make({ orders, fills: [] });
    const days = await svc.days(3);
    expect(days.map((d) => d.day)).toEqual(['2026-10-13', '2026-10-12', '2026-10-11']);
    expect(days[0]).toMatchObject({ orders: 1, filled: 1 });
    expect(days[1]).toMatchObject({ orders: 0 });
    expect(days[2]).toMatchObject({ orders: 1 });
    expect(db.queryLedgerOrders).toHaveBeenCalledWith(expect.objectContaining({ fromMs: Date.parse('2026-10-11T00:00:00Z'), toMs: Date.parse('2026-10-14T00:00:00Z'), statusGroup: 'all' }));
  });

  it('adds up the pairs of each day from the pair orders, including a closing order placed later', async () => {
    const buy = row({ id: 'pb', exchange: 'okx', side: 'buy', pairId: 'pair_1', source: 'pair', filledSize: 1, avgFillPrice: 100 });
    const sell = row({ id: 'ps', exchange: 'mexc', side: 'sell', pairId: 'pair_1', source: 'pair', filledSize: 1, avgFillPrice: 101, createdAt: T + 10 });
    const { svc } = make({
      orders: [buy, sell],
      pairOrders: [buy, sell],
      fills: [fill({ id: 'fb', orderId: 'pb', price: 100, size: 1, fee: 0.1 }), fill({ id: 'fs', orderId: 'ps', price: 101, size: 1, fee: 0.1 })],
    });
    const [today] = await svc.days(1);
    expect(today.pairs).toBe(1);
    expect(today.pairsNetUsd).toBeCloseTo(0.8, 9);
  });
});

describe('HistoryService.pairs', () => {
  it('returns the pairs that started in the range, newest first, with their net result', async () => {
    const mk = (id: string, pairId: string, at: number) => [
      row({ id: `${id}b`, side: 'buy', exchange: 'okx', pairId, createdAt: at, filledSize: 1, avgFillPrice: 100 }),
      row({ id: `${id}s`, side: 'sell', exchange: 'mexc', pairId, createdAt: at + 5, filledSize: 1, avgFillPrice: 100.5 }),
    ];
    const { svc, db } = make({ pairOrders: [...mk('o', 'pair_old', T - 3 * DAY), ...mk('n', 'pair_new', T)], fills: [] });
    const pairs = await svc.pairs('2026-10-13', '2026-10-13');
    expect(pairs.map((p) => p.id)).toEqual(['pair_new']);
    expect(db.queryPairOrders).toHaveBeenCalledWith(Date.parse('2026-10-13T00:00:00Z'), Date.parse('2026-10-14T00:00:00Z'));
  });
});

describe('ordersCsv', () => {
  it('writes one line per order with the day, the fee in USD, the pair and the exchange id, and defuses a formula in a note', () => {
    const o = toHistoryOrder(row({ reason: '=HYPERLINK("http://x")', pairId: 'pair_1', source: 'trader' }), [fill()]);
    const csv = ordersCsv([o]);
    const [header, line] = csv.split('\r\n');
    expect(header).toBe('time_utc,day,exchange,symbol,side,type,status,size,price,filled_size,avg_fill_price,filled_usd,notional_usd,fee_usd,source,pair_id,exchange_order_id,reason');
    expect(line.startsWith('2026-10-13T10:00:00.000Z,2026-10-13,mexc,BTCUSDT,buy,market,filled,0.00006,,0.00006,83570.84,')).toBe(true);
    expect(line).toContain(',trader,pair_1,X1,');
    expect(line).toContain(`"'=HYPERLINK(""http://x"")"`);
  });
});

describe('HistoryService.refresh', () => {
  const open = (id: string, over: Partial<LedgerOrderRow> = {}) => row({ id, status: 'submitted', filledSize: 0, avgFillPrice: null, type: 'limit', price: 79400, exchangeOrderId: `E-${id}`, ...over });

  it('asks the exchange about each open order that has an exchange id, and records what changed', async () => {
    const mexc = venueDouble('mexc', {
      getOrder: jest.fn(async (id: string) => (id === 'E-a' ? { id: 'E-a', status: 'cancelled', filledSize: 0 } : { id: 'E-b', status: 'filled', filledSize: 0.00006, avgFillPrice: 79000 })),
    });
    const { svc, db } = make({ open: [open('a'), open('b')], venues: [mexc] });
    const r = await svc.refresh();
    expect(r).toEqual({ checked: 2, updated: 2, skipped: 0 });
    expect(mexc.getOrder).toHaveBeenCalledWith('E-a', 'BTCUSDT');
    expect(db.updateLedgerOrder).toHaveBeenCalledWith('a', { status: 'cancelled', filledSize: 0, avgFillPrice: undefined });
    expect(db.updateLedgerOrder).toHaveBeenCalledWith('b', { status: 'filled', filledSize: 0.00006, avgFillPrice: 79000 });
  });

  it('does not write when nothing changed, and counts orders it could not ask about', async () => {
    const mexc = venueDouble('mexc', { getOrder: jest.fn(async () => ({ id: 'E-a', status: 'submitted', filledSize: 0 })) });
    const { svc, db } = make({
      open: [open('a'), open('noid', { exchangeOrderId: null }), open('okx1', { exchange: 'okx' })],
      venues: [mexc, venueDouble('okx', { isConfigured: false })],
    });
    const r = await svc.refresh();
    expect(r).toEqual({ checked: 1, updated: 0, skipped: 2 });
    expect(db.updateLedgerOrder).not.toHaveBeenCalled();
  });

  it('counts an order the exchange does not answer for, or that throws, as skipped, and carries on with the rest', async () => {
    const mexc = venueDouble('mexc', {
      getOrder: jest.fn(async (id: string) => {
        if (id === 'E-a') throw new Error('timeout');
        if (id === 'E-b') return null;
        return { id, status: 'filled', filledSize: 1, avgFillPrice: 5 };
      }),
    });
    const { svc } = make({ open: [open('a'), open('b'), open('c')], venues: [mexc] });
    expect(await svc.refresh()).toEqual({ checked: 3, updated: 1, skipped: 2 });
  });

  it('looks only at orders from the last seven days, at most 60 at a time', async () => {
    const { svc, db } = make({ open: [] });
    await svc.refresh();
    expect(db.openLedgerOrders).toHaveBeenCalledWith(NOW - 7 * DAY, 60);
  });
});
