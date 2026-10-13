import type { Order } from '@arb-monitor/shared-types';
import { OrderNotSentError } from '../venue';
import { KucoinVenue } from './kucoin-venue';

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
  return { fetchFn, calls, posted: () => calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/hf/orders') };
}

const ok = (data: unknown): Reply => ({ body: { code: '200000', data } });
const RULES = ok({ symbol: 'BTC-USDT', enableTrading: true, baseIncrement: '0.00001', priceIncrement: '0.1', baseMinSize: '0.00001' });

const order = (over: Partial<Order> = {}): Order => ({
  id: 'ord_1700000000000_ab3de',
  exchange: 'kucoin',
  symbol: 'BTCUSDT',
  side: 'buy',
  type: 'market',
  size: 0.0020019,
  status: 'pending',
  requestedSize: 0.0020019,
  filledSize: 0,
  createdAt: '2026-10-06T00:00:00.000Z',
  updatedAt: '2026-10-06T00:00:00.000Z',
  fills: [],
  ...over,
});

const filled = { id: 'K1', symbol: 'BTC-USDT', size: '0.002', dealSize: '0.002', dealFunds: '120', fee: '0.12', feeCurrency: 'USDT', active: false, cancelExist: false };
const CREDS = { apiKey: 'kckey', apiSecret: 'kcsecret', passphrase: 'kcpass' };

function make(table: Record<string, Reply[]>) {
  const net = network({ 'GET /api/v2/symbols/BTC-USDT': [RULES], ...table });
  const sleep = jest.fn(async (_ms: number) => undefined);
  const venue = new KucoinVenue({ fetchFn: net.fetchFn as never, now: () => 1_700_000_000_000, sleep });
  venue.configureCredentials(CREDS);
  return { venue, net, sleep };
}

describe('KucoinVenue identity and credentials', () => {
  it('identifies itself and is configured only with a key, a secret and a passphrase', () => {
    const v = new KucoinVenue({ fetchFn: jest.fn() as never });
    expect(v.id).toBe('kucoin');
    expect(v.label).toBe('KuCoin');
    v.configureCredentials({ apiKey: 'k', apiSecret: 's' });
    expect(v.isConfigured).toBe(false);
    v.configureCredentials(CREDS);
    expect(v.isConfigured).toBe(true);
    v.clearCredentials();
    expect(v.isConfigured).toBe(false);
  });

  it('refuses to execute without credentials, and that counts as not sent', async () => {
    const v = new KucoinVenue({ fetchFn: jest.fn() as never });
    const err = await v.execute(order()).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(v.classifyError(err)).toBe('definitive');
  });
});

describe('KucoinVenue.execute', () => {
  it('places a market buy as BTC-USDT with our id as clientOid, signs it, then reads back fill and fee', async () => {
    const { venue, net } = make({
      'POST /api/v1/hf/orders': [ok({ orderId: 'K1', clientOid: 'ord_1700000000000_ab3de' })],
      'GET /api/v1/hf/orders/K1': [ok(filled)],
    });
    const res = await venue.execute(order());
    const post = net.posted()[0];
    expect(JSON.parse(post.body as string)).toEqual({ clientOid: 'ord_1700000000000_ab3de', side: 'buy', symbol: 'BTC-USDT', type: 'market', size: '0.002' });
    expect(post.headers['KC-API-KEY']).toBe('kckey');
    expect(post.headers['KC-API-SIGN']).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(post.headers['KC-API-KEY-VERSION']).toBe('3');
    expect(post.headers['KC-API-PASSPHRASE']).not.toBe('kcpass');
    const read = net.calls.find((c) => c.method === 'GET' && c.path === '/api/v1/hf/orders/K1')!;
    expect(read.query.get('symbol')).toBe('BTC-USDT');

    expect(res.order.status).toBe('filled');
    expect(res.order.exchange).toBe('kucoin');
    expect(res.order.filledSize).toBeCloseTo(0.002, 9);
    expect(res.order.avgFillPrice).toBeCloseTo(60000, 6);
    expect(res.fill).toMatchObject({ orderId: 'K1', exchange: 'kucoin', side: 'buy', fee: 0.12, feeAsset: 'USDT' });
    expect(res.order.exchangeOrderId).toBe('K1');
  });

  it('places a limit sell with price on the exchange step, good-till-cancelled, and reports it open', async () => {
    const { venue, net } = make({
      'POST /api/v1/hf/orders': [ok({ orderId: 'K2', clientOid: 'x' })],
      'GET /api/v1/hf/orders/K2': [ok({ ...filled, id: 'K2', dealSize: '0', dealFunds: '0', fee: '0', active: true })],
    });
    const res = await venue.execute(order({ side: 'sell', type: 'limit', price: 60000.46, size: 0.001 }));
    expect(JSON.parse(net.posted()[0].body as string)).toEqual({
      clientOid: 'ord_1700000000000_ab3de', side: 'sell', symbol: 'BTC-USDT', type: 'limit', size: '0.001', price: '60000.5', timeInForce: 'GTC',
    });
    expect(res.order.status).toBe('submitted');
    expect(res.fill).toBeUndefined();
  });

  it('reports a partly filled, then cancelled order as partially filled', async () => {
    const { venue } = make({
      'POST /api/v1/hf/orders': [ok({ orderId: 'K3' })],
      'GET /api/v1/hf/orders/K3': [ok({ ...filled, id: 'K3', dealSize: '0.001', dealFunds: '60', active: false, cancelExist: true })],
    });
    const res = await venue.execute(order({ type: 'limit', price: 60000, size: 0.002 }));
    expect(res.order.status).toBe('partially_filled');
    expect(res.order.filledSize).toBeCloseTo(0.001, 9);
  });

  it('loads the symbol rules once', async () => {
    const { venue, net } = make({ 'POST /api/v1/hf/orders': [ok({ orderId: 'K1' })], 'GET /api/v1/hf/orders/K1': [ok(filled)] });
    await venue.execute(order());
    await venue.execute(order({ id: 'ord_2' }));
    expect(net.calls.filter((c) => c.path === '/api/v2/symbols/BTC-USDT')).toHaveLength(1);
  });

  it('sends nothing for a size below the exchange minimum, a halted symbol, unreadable rules or a non-USDT symbol', async () => {
    const small = make({ 'POST /api/v1/hf/orders': [ok({})] });
    await expect(small.venue.execute(order({ size: 0.000001 }))).rejects.toBeInstanceOf(OrderNotSentError);
    expect(small.net.posted()).toHaveLength(0);

    const halted = make({ 'GET /api/v2/symbols/BTC-USDT': [ok({ enableTrading: false, baseIncrement: '0.00001', priceIncrement: '0.1', baseMinSize: '0.00001' })], 'POST /api/v1/hf/orders': [ok({})] });
    await expect(halted.venue.execute(order())).rejects.toBeInstanceOf(OrderNotSentError);
    expect(halted.net.posted()).toHaveLength(0);

    const down = make({ 'GET /api/v2/symbols/BTC-USDT': [{ status: 500, body: {} }], 'POST /api/v1/hf/orders': [ok({})] });
    await expect(down.venue.execute(order())).rejects.toBeInstanceOf(OrderNotSentError);
    expect(down.net.posted()).toHaveLength(0);

    const odd = make({ 'POST /api/v1/hf/orders': [ok({})] });
    await expect(odd.venue.execute(order({ symbol: 'BTCUSDC' }))).rejects.toBeInstanceOf(OrderNotSentError);
    expect(odd.net.posted()).toHaveLength(0);
  });

  it('treats a refusal inside an HTTP 200 answer (code other than 200000) as definitive, without a lookup', async () => {
    const { venue, net } = make({ 'POST /api/v1/hf/orders': [{ body: { code: '200004', msg: 'Balance insufficient' } }] });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toMatch(/KuCoin POST \/api\/v1\/hf\/orders -> HTTP 400/);
    expect(String(err.message)).toContain('Balance insufficient');
    expect(venue.classifyError(err)).toBe('definitive');
    expect(net.calls.filter((c) => c.path.includes('client-order'))).toHaveLength(0);
  });

  it('treats an HTTP 4xx as definitive', async () => {
    const { venue } = make({ 'POST /api/v1/hf/orders': [{ status: 400, body: { code: '400100', msg: 'size invalid' } }] });
    expect(venue.classifyError(await venue.execute(order()).catch((e) => e))).toBe('definitive');
  });

  it('resolves an unconfirmed placement by looking the order up by clientOid', async () => {
    const { venue, net } = make({
      'POST /api/v1/hf/orders': [new Error('The operation was aborted due to timeout')],
      'GET /api/v1/hf/orders/client-order/ord_1700000000000_ab3de': [ok({ ...filled, id: 'K9' })],
      'GET /api/v1/hf/orders/K9': [ok({ ...filled, id: 'K9' })],
    });
    const res = await venue.execute(order());
    expect(net.calls.some((c) => c.path === '/api/v1/hf/orders/client-order/ord_1700000000000_ab3de')).toBe(true);
    expect(res.order.status).toBe('filled');
  });

  it('stays unconfirmed when the placement timed out and the lookup finds nothing', async () => {
    const { venue } = make({
      'POST /api/v1/hf/orders': [new Error('fetch failed')],
      'GET /api/v1/hf/orders/client-order/ord_1700000000000_ab3de': [{ status: 400, body: { code: '400100', msg: 'order not exist' } }],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toBe('fetch failed');
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('returns the order as submitted, never failed, when it was accepted but its state cannot be read', async () => {
    const { venue, sleep } = make({
      'POST /api/v1/hf/orders': [ok({ orderId: 'K4' })],
      'GET /api/v1/hf/orders/K4': [new Error('fetch failed')],
    });
    const res = await venue.execute(order());
    expect(res.order.status).toBe('submitted');
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('treats an accepted answer without an order id as unconfirmed', async () => {
    const { venue } = make({
      'POST /api/v1/hf/orders': [ok({})],
      'GET /api/v1/hf/orders/client-order/ord_1700000000000_ab3de': [{ status: 400, body: {} }],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toMatch(/without an order id/);
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('pauses signed calls after the exchange rejects the key, and lifts the pause with new credentials', async () => {
    const { venue, net } = make({ 'POST /api/v1/hf/orders': [{ status: 401, body: { code: '400005', msg: 'Invalid KC-API-SIGN' } }] });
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

describe('KucoinVenue read paths', () => {
  it('lists non-empty balances of the Spot HF account', async () => {
    const { venue, net } = make({
      'GET /api/v1/accounts': [ok([
        { currency: 'BTC', type: 'trade_hf', balance: '0.5', available: '0.4', holds: '0.1' },
        { currency: 'ETH', type: 'trade_hf', balance: '0', available: '0', holds: '0' },
        { currency: 'USDT', type: 'trade_hf', balance: '10', available: '10', holds: '0' },
      ])],
    });
    expect(await venue.getAccountBalance()).toEqual([
      { asset: 'BTC', free: 0.4, locked: 0.1 },
      { asset: 'USDT', free: 10, locked: 0 },
    ]);
    expect(net.calls[0].query.get('type')).toBe('trade_hf');
  });

  it('cancels an order on the configured instrument', async () => {
    const { venue, net } = make({ 'DELETE /api/v1/hf/orders/K1': [ok({ orderId: 'K1' })] });
    expect((await venue.cancel('K1'))?.status).toBe('cancelled');
    expect(net.calls.find((c) => c.method === 'DELETE')!.query.get('symbol')).toBe('BTC-USDT');
  });

  it('returns null when a cancel or lookup fails', async () => {
    const { venue } = make({ 'DELETE /api/v1/hf/orders/K1': [{ status: 400, body: {} }], 'GET /api/v1/hf/orders/K1': [{ status: 400, body: {} }] });
    expect(await venue.cancel('K1')).toBeNull();
    expect(await venue.getOrder('K1')).toBeNull();
  });

  it('maps open orders to domain orders', async () => {
    const { venue } = make({
      'GET /api/v1/hf/orders/active': [ok([{ id: 'K5', symbol: 'BTC-USDT', side: 'buy', type: 'limit', size: '0.01', price: '59000', dealSize: '0', dealFunds: '0', active: true, cancelExist: false, createdAt: 1700000000000, lastUpdatedAt: 1700000000500 }])],
    });
    const open = await venue.getOpenOrders();
    expect(open[0]).toMatchObject({ id: 'K5', exchange: 'kucoin', side: 'buy', type: 'limit', status: 'submitted', requestedSize: 0.01, symbol: 'BTCUSDT', price: 59000 });
  });
});

describe('KucoinVenue.validateKey', () => {
  const info = (permission: string, ipWhitelist = '203.0.113.9') => ok({ apiKey: 'kckey', permission, ipWhitelist, isMaster: true, uid: 1 });
  const opened = ok(true);

  it('accepts a spot key, reads the IP allowlist, and knows withdrawal permission', async () => {
    const { venue } = make({ 'GET /api/v1/user/api-key': [info('General,Spot')], 'GET /api/v1/hf/accounts/opened': [opened] });
    expect(await venue.validateKey(CREDS)).toEqual({ spotTrading: true, withdrawalsEnabled: false, withdrawalsUnknown: false, ipRestricted: true });
  });

  it('reports a key without an IP allowlist as not restricted', async () => {
    const { venue } = make({ 'GET /api/v1/user/api-key': [info('General,Spot', '')], 'GET /api/v1/hf/accounts/opened': [opened] });
    expect((await venue.validateKey(CREDS)).ipRestricted).toBe(false);
  });

  it('accepts a key that has the Transfer permission and reports that it can move funds out', async () => {
    const { venue } = make({ 'GET /api/v1/user/api-key': [info('General,Spot,Transfer')], 'GET /api/v1/hf/accounts/opened': [opened] });
    expect(await venue.validateKey(CREDS)).toMatchObject({ spotTrading: true, withdrawalsEnabled: true });
  });

  it('accepts a key that cannot trade spot and reports it', async () => {
    const { venue } = make({ 'GET /api/v1/user/api-key': [info('General')], 'GET /api/v1/hf/accounts/opened': [opened] });
    expect(await venue.validateKey(CREDS)).toMatchObject({ spotTrading: false });
  });

  it('tells the owner when the Spot HF account is not opened', async () => {
    const { venue } = make({ 'GET /api/v1/user/api-key': [info('General,Spot')], 'GET /api/v1/hf/accounts/opened': [ok(false)] });
    const p = await venue.validateKey(CREDS);
    expect(p.notes?.join(' ')).toMatch(/Spot HF account/);
  });

  it('reports a rejected key with the exchange message, never the key, secret or passphrase', async () => {
    const { venue } = make({ 'GET /api/v1/user/api-key': [{ status: 401, body: { code: '400005', msg: 'Invalid KC-API-SIGN' } }] });
    const err = await venue.validateKey(CREDS).catch((e) => e);
    expect(err.code).toBe('key_rejected');
    expect(err.message).toContain('Invalid KC-API-SIGN');
    for (const secret of ['kckey', 'kcsecret', 'kcpass']) expect(err.message).not.toContain(secret);
  });

  it('reports an unreachable exchange, and does not touch the configured credentials', async () => {
    const { venue } = make({ 'GET /api/v1/user/api-key': [new Error('fetch failed')] });
    await expect(venue.validateKey({ apiKey: 'other', apiSecret: 'other', passphrase: 'other' })).rejects.toMatchObject({ code: 'exchange_unreachable' });
    expect(venue.isConfigured).toBe(true);
  });
});

describe('KucoinVenue read paths for any symbol', () => {
  const ethRow = (id: string) => ({ id, symbol: 'ETH-USDT', side: 'buy', type: 'limit', size: '1', price: '2000', dealSize: '0', dealFunds: '0', active: true, cancelExist: false, createdAt: 1700000000000, lastUpdatedAt: 1700000000500 });

  it('cancels and looks up an order on the symbol it is given, in KuCoin form', async () => {
    const { venue, net } = make({
      'DELETE /api/v1/hf/orders/K9': [ok({ orderId: 'K9' })],
      'GET /api/v1/hf/orders/K9': [ok(ethRow('K9'))],
    });
    const cancelled = await venue.cancel('K9', 'ETHUSDT');
    expect(cancelled).toMatchObject({ status: 'cancelled', symbol: 'ETHUSDT', route: 'ETH-USDT' });
    expect(net.calls.find((c) => c.method === 'DELETE')!.query.get('symbol')).toBe('ETH-USDT');
    expect((await venue.getOrder('K9', 'ETHUSDT'))?.symbol).toBe('ETHUSDT');
    expect(net.calls.find((c) => c.method === 'GET' && c.path === '/api/v1/hf/orders/K9')!.query.get('symbol')).toBe('ETH-USDT');
  });

  it('lists open orders for each symbol it is asked about and skips one that fails', async () => {
    const { venue, net } = make({ 'GET /api/v1/hf/orders/active': [ok([ethRow('K5')]), { status: 500, body: {} }] });
    const open = await venue.getOpenOrders(undefined, ['ETHUSDT', 'SOLUSDT']);
    expect(open.map((o) => o.id)).toEqual(['K5']);
    expect(net.calls.filter((c) => c.path === '/api/v1/hf/orders/active').map((c) => c.query.get('symbol'))).toEqual(['ETH-USDT', 'SOL-USDT']);
  });

  it('sends nothing for a symbol it cannot write in KuCoin form (not USDT-quoted)', async () => {
    const { venue, net } = make({});
    expect(await venue.cancel('K9', 'ETHBTC')).toBeNull();
    expect(await venue.getOrder('K9', 'ETHBTC')).toBeNull();
    expect(net.calls).toHaveLength(0);
  });
});
