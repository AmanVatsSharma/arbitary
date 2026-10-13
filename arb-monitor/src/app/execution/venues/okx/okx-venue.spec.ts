import type { Order } from '@arb-monitor/shared-types';
import { OrderNotSentError } from '../venue';
import { OkxVenue } from './okx-venue';

type Reply = { status?: number; body?: unknown } | Error;

/** A fake network: replies are queued per "METHOD /path"; the last one repeats. Every call is recorded. */
function network(table: Record<string, Reply[]>) {
  const calls: Array<{ method: string; path: string; query: URLSearchParams; headers: Record<string, string>; body?: string }> = [];
  const fetchFn = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname, query: u.searchParams, headers: init.headers, body: init.body });
    const key = `${init.method} ${u.pathname}`;
    const queue = table[key];
    if (!queue) throw new Error(`unexpected call ${key}`);
    const reply = queue.length > 1 ? queue.shift()! : queue[0];
    if (reply instanceof Error) throw reply;
    const status = reply.status ?? 200;
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(reply.body ?? {}) };
  });
  return { fetchFn, calls, posted: () => calls.filter((c) => c.method === 'POST' && c.path === '/api/v5/trade/order') };
}

const ok = (data: unknown): Reply => ({ body: { code: '0', msg: '', data } });
const RULES = ok([{ instId: 'BTC-USDT', state: 'live', lotSz: '0.00000001', minSz: '0.00001', tickSz: '0.1' }]);
const placedOk = ok([{ ordId: 'O1', clOrdId: 'ord1700000000000ab3de', sCode: '0', sMsg: '' }]);

const order = (over: Partial<Order> = {}): Order => ({
  id: 'ord_1700000000000_ab3de',
  exchange: 'okx',
  symbol: 'BTCUSDT',
  side: 'buy',
  type: 'market',
  size: 0.002,
  status: 'pending',
  requestedSize: 0.002,
  filledSize: 0,
  createdAt: '2026-10-06T00:00:00.000Z',
  updatedAt: '2026-10-06T00:00:00.000Z',
  fills: [],
  ...over,
});

const filledRow = { ordId: 'O1', instId: 'BTC-USDT', state: 'filled', sz: '0.002', accFillSz: '0.002', avgPx: '60000', fee: '-0.12', feeCcy: 'USDT', px: '', side: 'buy', ordType: 'market' };
const CREDS = { apiKey: 'okkey', apiSecret: 'OKSECRET', passphrase: 'okpass' };

function make(table: Record<string, Reply[]>) {
  const net = network({ 'GET /api/v5/public/instruments': [RULES], ...table });
  const sleep = jest.fn(async (_ms: number) => undefined);
  const venue = new OkxVenue({ fetchFn: net.fetchFn as never, now: () => 1_700_000_000_000, sleep });
  venue.configureCredentials(CREDS);
  return { venue, net, sleep };
}

describe('OkxVenue identity and credentials', () => {
  it('identifies itself and is configured only with a key, a secret and a passphrase', () => {
    const v = new OkxVenue({ fetchFn: jest.fn() as never });
    expect(v.id).toBe('okx');
    expect(v.label).toBe('OKX');
    v.configureCredentials({ apiKey: 'k', apiSecret: 's' });
    expect(v.isConfigured).toBe(false);
    v.configureCredentials(CREDS);
    expect(v.isConfigured).toBe(true);
    v.clearCredentials();
    expect(v.isConfigured).toBe(false);
  });

  it('refuses to execute without credentials, and that counts as not sent', async () => {
    const v = new OkxVenue({ fetchFn: jest.fn() as never });
    const err = await v.execute(order()).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(v.classifyError(err)).toBe('definitive');
  });
});

describe('OkxVenue.execute', () => {
  it('places a spot market buy in base units (tgtCcy base_ccy), with a letters-and-digits clOrdId, then reads back fill and fee', async () => {
    const { venue, net } = make({ 'POST /api/v5/trade/order': [placedOk], 'GET /api/v5/trade/order': [ok([filledRow])] });
    const res = await venue.execute(order());
    const post = net.posted()[0];
    expect(JSON.parse(post.body as string)).toEqual({
      instId: 'BTC-USDT', tdMode: 'cash', side: 'buy', ordType: 'market', sz: '0.002', tgtCcy: 'base_ccy', clOrdId: 'ord1700000000000ab3de',
    });
    expect(post.headers['OK-ACCESS-KEY']).toBe('okkey');
    expect(post.headers['OK-ACCESS-SIGN']).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(post.headers['OK-ACCESS-PASSPHRASE']).toBe('okpass');
    const read = net.calls.find((c) => c.method === 'GET' && c.path === '/api/v5/trade/order')!;
    expect(read.query.get('instId')).toBe('BTC-USDT');
    expect(read.query.get('ordId')).toBe('O1');

    expect(res.order.status).toBe('filled');
    expect(res.order.exchange).toBe('okx');
    expect(res.order.avgFillPrice).toBe(60000);
    expect(res.fill).toMatchObject({ orderId: 'O1', exchange: 'okx', side: 'buy', size: 0.002, fee: 0.12, feeAsset: 'USDT' });
    expect(res.order.exchangeOrderId).toBe('O1');
  });

  it('places a limit sell with price on the tick size and no target currency', async () => {
    const { venue, net } = make({
      'POST /api/v5/trade/order': [placedOk],
      'GET /api/v5/trade/order': [ok([{ ...filledRow, state: 'live', accFillSz: '0', avgPx: '', fee: '0' }])],
    });
    const res = await venue.execute(order({ side: 'sell', type: 'limit', price: 60000.46, size: 0.001 }));
    expect(JSON.parse(net.posted()[0].body as string)).toEqual({
      instId: 'BTC-USDT', tdMode: 'cash', side: 'sell', ordType: 'limit', sz: '0.001', px: '60000.5', clOrdId: 'ord1700000000000ab3de',
    });
    expect(res.order.status).toBe('submitted');
    expect(res.fill).toBeUndefined();
  });

  it('maps partially filled and cancelled-after-partial states', async () => {
    const part = make({ 'POST /api/v5/trade/order': [placedOk], 'GET /api/v5/trade/order': [ok([{ ...filledRow, state: 'partially_filled', accFillSz: '0.001' }])] });
    expect((await part.venue.execute(order({ type: 'limit', price: 60000 }))).order.status).toBe('partially_filled');
    const cancelled = make({ 'POST /api/v5/trade/order': [placedOk], 'GET /api/v5/trade/order': [ok([{ ...filledRow, state: 'canceled', accFillSz: '0.001' }])] });
    expect((await cancelled.venue.execute(order({ type: 'limit', price: 60000 }))).order.status).toBe('partially_filled');
    const none = make({ 'POST /api/v5/trade/order': [placedOk], 'GET /api/v5/trade/order': [ok([{ ...filledRow, state: 'canceled', accFillSz: '0' }])] });
    expect((await none.venue.execute(order({ type: 'limit', price: 60000 }))).order.status).toBe('cancelled');
  });

  it('loads the instrument rules once', async () => {
    const { venue, net } = make({ 'POST /api/v5/trade/order': [placedOk], 'GET /api/v5/trade/order': [ok([filledRow])] });
    await venue.execute(order());
    await venue.execute(order({ id: 'ord_2' }));
    expect(net.calls.filter((c) => c.path === '/api/v5/public/instruments')).toHaveLength(1);
  });

  it('sends nothing for a size below the minimum, a suspended instrument, unreadable rules or a non-USDT symbol', async () => {
    const small = make({ 'POST /api/v5/trade/order': [ok([])] });
    await expect(small.venue.execute(order({ size: 0.000001 }))).rejects.toBeInstanceOf(OrderNotSentError);
    expect(small.net.posted()).toHaveLength(0);

    const halted = make({ 'GET /api/v5/public/instruments': [ok([{ instId: 'BTC-USDT', state: 'suspend', lotSz: '0.00000001', minSz: '0.00001', tickSz: '0.1' }])], 'POST /api/v5/trade/order': [ok([])] });
    await expect(halted.venue.execute(order())).rejects.toBeInstanceOf(OrderNotSentError);
    expect(halted.net.posted()).toHaveLength(0);

    const down = make({ 'GET /api/v5/public/instruments': [{ status: 500, body: {} }], 'POST /api/v5/trade/order': [ok([])] });
    await expect(down.venue.execute(order())).rejects.toBeInstanceOf(OrderNotSentError);
    expect(down.net.posted()).toHaveLength(0);

    const odd = make({ 'POST /api/v5/trade/order': [ok([])] });
    await expect(odd.venue.execute(order({ symbol: 'BTCUSDC' }))).rejects.toBeInstanceOf(OrderNotSentError);
    expect(odd.net.posted()).toHaveLength(0);
  });

  it('treats a refusal inside an HTTP 200 answer (sCode other than 0) as definitive, without a lookup', async () => {
    const { venue, net } = make({
      'POST /api/v5/trade/order': [{ body: { code: '1', msg: '', data: [{ ordId: '', clOrdId: 'x', sCode: '51008', sMsg: 'Order failed. Insufficient USDT balance' }] } }],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toMatch(/OKX POST \/api\/v5\/trade\/order -> HTTP 400/);
    expect(String(err.message)).toContain('Insufficient USDT balance');
    expect(venue.classifyError(err)).toBe('definitive');
    expect(net.calls.filter((c) => c.method === 'GET' && c.path === '/api/v5/trade/order')).toHaveLength(0);
  });

  it('treats a gateway or system error code as unconfirmed, because the order may have reached the engine', async () => {
    const { venue } = make({
      'POST /api/v5/trade/order': [{ body: { code: '50013', msg: 'System is busy', data: [] } }],
      'GET /api/v5/trade/order': [{ status: 400, body: { code: '51603', msg: 'Order does not exist' } }],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('treats an HTTP 4xx as definitive', async () => {
    const { venue } = make({ 'POST /api/v5/trade/order': [{ status: 400, body: { code: '50000', msg: 'Body cannot be empty' } }] });
    expect(venue.classifyError(await venue.execute(order()).catch((e) => e))).toBe('definitive');
  });

  it('resolves an unconfirmed placement by looking the order up by clOrdId', async () => {
    const { venue, net } = make({
      'POST /api/v5/trade/order': [new Error('The operation was aborted due to timeout')],
      'GET /api/v5/trade/order': [ok([filledRow]), ok([filledRow])],
    });
    const res = await venue.execute(order());
    const lookup = net.calls.find((c) => c.method === 'GET' && c.path === '/api/v5/trade/order')!;
    expect(lookup.query.get('clOrdId')).toBe('ord1700000000000ab3de');
    expect(res.order.status).toBe('filled');
  });

  it('stays unconfirmed when the placement timed out and the lookup finds nothing', async () => {
    const { venue } = make({
      'POST /api/v5/trade/order': [new Error('fetch failed')],
      'GET /api/v5/trade/order': [{ body: { code: '51603', msg: 'Order does not exist', data: [] } }],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toBe('fetch failed');
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('returns the order as submitted, never failed, when it was accepted but its state cannot be read', async () => {
    const { venue, sleep } = make({ 'POST /api/v5/trade/order': [placedOk], 'GET /api/v5/trade/order': [new Error('fetch failed')] });
    const res = await venue.execute(order());
    expect(res.order.status).toBe('submitted');
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('treats an accepted answer without an order id as unconfirmed', async () => {
    const { venue } = make({
      'POST /api/v5/trade/order': [ok([{ sCode: '0', sMsg: '' }])],
      'GET /api/v5/trade/order': [{ status: 400, body: {} }],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toMatch(/without an order id/);
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('pauses signed calls after the exchange rejects the key, and lifts the pause with new credentials', async () => {
    const { venue, net } = make({ 'POST /api/v5/trade/order': [{ status: 401, body: { code: '50111', msg: 'Invalid OK-ACCESS-KEY' } }] });
    await venue.execute(order()).catch(() => undefined);
    const before = net.calls.length;
    const err = await venue.execute(order({ id: 'ord_2' })).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(net.calls.length).toBe(before);
    venue.configureCredentials({ ...CREDS, apiKey: 'new' });
    await venue.execute(order({ id: 'ord_3' })).catch(() => undefined);
    expect(net.calls.length).toBeGreaterThan(before);
  });
});

describe('OkxVenue read paths', () => {
  it('lists non-empty balances', async () => {
    const { venue } = make({
      'GET /api/v5/account/balance': [ok([{ details: [
        { ccy: 'BTC', availBal: '0.4', frozenBal: '0.1' },
        { ccy: 'ETH', availBal: '0', frozenBal: '0' },
        { ccy: 'USDT', availBal: '10', frozenBal: '0' },
      ] }])],
    });
    expect(await venue.getAccountBalance()).toEqual([
      { asset: 'BTC', free: 0.4, locked: 0.1 },
      { asset: 'USDT', free: 10, locked: 0 },
    ]);
  });

  it('cancels an order on the configured instrument', async () => {
    const { venue, net } = make({ 'POST /api/v5/trade/cancel-order': [ok([{ ordId: 'O1', sCode: '0', sMsg: '' }])] });
    expect((await venue.cancel('O1'))?.status).toBe('cancelled');
    expect(JSON.parse(net.calls.find((c) => c.path === '/api/v5/trade/cancel-order')!.body as string)).toEqual({ instId: 'BTC-USDT', ordId: 'O1' });
  });

  it('returns null when a cancel is refused or a lookup fails', async () => {
    const { venue } = make({
      'POST /api/v5/trade/cancel-order': [ok([{ ordId: 'O1', sCode: '51400', sMsg: 'Cancellation failed as the order does not exist.' }])],
      'GET /api/v5/trade/order': [{ status: 400, body: {} }],
    });
    expect(await venue.cancel('O1')).toBeNull();
    expect(await venue.getOrder('O1')).toBeNull();
  });

  it('maps open orders to domain orders', async () => {
    const { venue } = make({
      'GET /api/v5/trade/orders-pending': [ok([{ ordId: 'O5', instId: 'BTC-USDT', side: 'buy', ordType: 'limit', sz: '0.01', px: '59000', accFillSz: '0', avgPx: '', fee: '0', feeCcy: 'USDT', state: 'live', cTime: '1700000000000', uTime: '1700000000500' }])],
    });
    const open = await venue.getOpenOrders();
    expect(open[0]).toMatchObject({ id: 'O5', exchange: 'okx', side: 'buy', type: 'limit', status: 'submitted', requestedSize: 0.01, symbol: 'BTCUSDT', price: 59000 });
  });
});

describe('OkxVenue.validateKey', () => {
  const cfg = (perm: string, ip = '203.0.113.9') => ok([{ perm, ip, uid: '1', label: 'arb' }]);

  it('accepts a trade key, reads the IP allowlist, and knows withdrawal permission', async () => {
    const { venue } = make({ 'GET /api/v5/account/config': [cfg('read_only,trade')] });
    expect(await venue.validateKey(CREDS)).toEqual({ spotTrading: true, withdrawalsEnabled: false, withdrawalsUnknown: false, ipRestricted: true });
  });

  it('reports a key without an IP allowlist as not restricted', async () => {
    const { venue } = make({ 'GET /api/v5/account/config': [cfg('read_only,trade', '')] });
    expect((await venue.validateKey(CREDS)).ipRestricted).toBe(false);
  });

  it('accepts a key that can withdraw and reports it', async () => {
    const { venue } = make({ 'GET /api/v5/account/config': [cfg('read_only,withdraw,trade')] });
    expect(await venue.validateKey(CREDS)).toMatchObject({ spotTrading: true, withdrawalsEnabled: true });
  });

  it('accepts a key that cannot trade and reports it', async () => {
    const { venue } = make({ 'GET /api/v5/account/config': [cfg('read_only')] });
    expect(await venue.validateKey(CREDS)).toMatchObject({ spotTrading: false, withdrawalsEnabled: false });
  });

  it('reports a rejected key with the exchange message, never the key, secret or passphrase', async () => {
    const { venue } = make({ 'GET /api/v5/account/config': [{ status: 401, body: { code: '50111', msg: 'Invalid OK-ACCESS-KEY' } }] });
    const err = await venue.validateKey(CREDS).catch((e) => e);
    expect(err.code).toBe('key_rejected');
    expect(err.message).toContain('Invalid OK-ACCESS-KEY');
    for (const secret of ['okkey', 'OKSECRET', 'okpass']) expect(err.message).not.toContain(secret);
  });

  it('reports an unreachable exchange, and does not touch the configured credentials', async () => {
    const { venue } = make({ 'GET /api/v5/account/config': [new Error('fetch failed')] });
    await expect(venue.validateKey({ apiKey: 'other', apiSecret: 'other', passphrase: 'other' })).rejects.toMatchObject({ code: 'exchange_unreachable' });
    expect(venue.isConfigured).toBe(true);
  });
});

describe('OkxVenue read paths for any symbol', () => {
  const ethRow = (id: string) => ({ ordId: id, instId: 'ETH-USDT', side: 'buy', ordType: 'limit', sz: '1', px: '2000', accFillSz: '0', avgPx: '', fee: '0', feeCcy: 'USDT', state: 'live', cTime: '1700000000000', uTime: '1700000000500' });

  it('cancels and looks up an order on the symbol it is given, in OKX form', async () => {
    const { venue, net } = make({
      'POST /api/v5/trade/cancel-order': [ok([{ ordId: 'O9', sCode: '0', sMsg: '' }])],
      'GET /api/v5/trade/order': [ok([ethRow('O9')])],
    });
    const cancelled = await venue.cancel('O9', 'ETHUSDT');
    expect(cancelled).toMatchObject({ status: 'cancelled', symbol: 'ETHUSDT', route: 'ETH-USDT' });
    expect(JSON.parse(net.calls.find((c) => c.path === '/api/v5/trade/cancel-order')!.body as string)).toEqual({ instId: 'ETH-USDT', ordId: 'O9' });
    expect((await venue.getOrder('O9', 'ETHUSDT'))?.symbol).toBe('ETHUSDT');
    expect(net.calls.find((c) => c.method === 'GET' && c.path === '/api/v5/trade/order')!.query.get('instId')).toBe('ETH-USDT');
  });

  it('lists open orders for each symbol it is asked about and skips one that fails', async () => {
    const { venue, net } = make({ 'GET /api/v5/trade/orders-pending': [ok([ethRow('O5')]), { status: 500, body: {} }] });
    const open = await venue.getOpenOrders(undefined, ['ETHUSDT', 'SOLUSDT']);
    expect(open.map((o) => o.id)).toEqual(['O5']);
    expect(net.calls.filter((c) => c.path === '/api/v5/trade/orders-pending').map((c) => c.query.get('instId'))).toEqual(['ETH-USDT', 'SOL-USDT']);
  });

  it('sends nothing for a symbol it cannot write in OKX form (not USDT-quoted)', async () => {
    const { venue, net } = make({});
    expect(await venue.cancel('O9', 'ETHBTC')).toBeNull();
    expect(await venue.getOrder('O9', 'ETHBTC')).toBeNull();
    expect(net.calls).toHaveLength(0);
  });
});
