import type { Order } from '@arb-monitor/shared-types';
import { KeyCheckError, OrderNotSentError } from '../venue';
import { MexcVenue } from './mexc-venue';

type Reply = { status?: number; body?: unknown } | Error;

/** A fake network: replies are queued per "METHOD /path"; the last one repeats. Every call is recorded. */
function network(table: Record<string, Reply[]>) {
  const calls: Array<{ method: string; path: string; query: URLSearchParams; headers: Record<string, string> }> = [];
  const fetchFn = jest.fn(async (url: string, init: { method: string; headers: Record<string, string> }) => {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname, query: u.searchParams, headers: init.headers });
    const key = `${init.method} ${u.pathname}`;
    const queue = table[key];
    if (!queue) throw new Error(`unexpected call ${key}`);
    const reply = queue.length > 1 ? queue.shift()! : queue[0];
    if (reply instanceof Error) throw reply;
    const status = reply.status ?? 200;
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(reply.body ?? {}) };
  });
  return { fetchFn, calls, posted: () => calls.filter((c) => c.method === 'POST' && c.path === '/api/v3/order') };
}

const RULES = {
  symbols: [{ symbol: 'BTCUSDT', baseSizePrecision: '0.000001', quotePrecision: 2, orderTypes: ['LIMIT', 'MARKET', 'LIMIT_MAKER'] }],
};

const order = (over: Partial<Order> = {}): Order => ({
  id: 'ord_1700000000000_ab3de',
  exchange: 'mexc',
  symbol: 'BTCUSDT',
  side: 'buy',
  type: 'market',
  size: 0.002001,
  status: 'pending',
  requestedSize: 0.002001,
  filledSize: 0,
  createdAt: '2026-10-06T00:00:00.000Z',
  updatedAt: '2026-10-06T00:00:00.000Z',
  fills: [],
  ...over,
});

const filledState = { orderId: 'M1', status: 'FILLED', executedQty: '0.002001', cummulativeQuoteQty: '120.06', price: '0' };

function make(table: Record<string, Reply[]>) {
  const net = network({ 'GET /api/v3/exchangeInfo': [{ body: RULES }], ...table });
  const sleep = jest.fn(async (_ms: number) => undefined);
  const venue = new MexcVenue({ fetchFn: net.fetchFn as never, now: () => 1_700_000_000_000, sleep });
  venue.configureCredentials({ apiKey: 'mx0testkey', apiSecret: 'testsecret' });
  return { venue, net, sleep };
}

describe('MexcVenue identity and credentials', () => {
  it('identifies itself and is configured only once credentials are loaded', () => {
    const v = new MexcVenue({ fetchFn: jest.fn() as never });
    expect(v.id).toBe('mexc');
    expect(v.label).toBe('MEXC');
    expect(v.isConfigured).toBe(false);
    v.configureCredentials({ apiKey: 'k', apiSecret: 's' });
    expect(v.isConfigured).toBe(true);
    v.clearCredentials();
    expect(v.isConfigured).toBe(false);
  });

  it('refuses to execute without credentials, and that counts as not sent', async () => {
    const v = new MexcVenue({ fetchFn: jest.fn() as never });
    const err = await v.execute(order()).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(v.classifyError(err)).toBe('definitive');
  });
});

describe('MexcVenue.execute', () => {
  it('places a market buy: floors to the exchange step, signs, tags our id, then reads back the fill and the fee', async () => {
    const { venue, net } = make({
      'POST /api/v3/order': [{ body: { symbol: 'BTCUSDT', orderId: 'M1' } }],
      'GET /api/v3/order': [{ body: filledState }],
      'GET /api/v3/myTrades': [{ body: [{ commission: '0.06', commissionAsset: 'USDT' }] }],
    });
    const res = await venue.execute(order({ size: 0.0020019 }));

    const post = net.posted()[0];
    expect(post.query.get('symbol')).toBe('BTCUSDT');
    expect(post.query.get('side')).toBe('BUY');
    expect(post.query.get('type')).toBe('MARKET');
    expect(post.query.get('quantity')).toBe('0.002001'); // floored, never rounded up
    expect(post.query.get('price')).toBeNull();
    expect(post.query.get('newClientOrderId')).toBe('ord_1700000000000_ab3de');
    expect(post.query.get('signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(post.headers['X-MEXC-APIKEY']).toBe('mx0testkey');

    expect(res.order.status).toBe('filled');
    expect(res.order.exchange).toBe('mexc');
    expect(res.order.filledSize).toBeCloseTo(0.002001, 9);
    expect(res.order.avgFillPrice).toBeCloseTo(120.06 / 0.002001, 6);
    expect(res.fill).toMatchObject({ orderId: 'M1', exchange: 'mexc', side: 'buy', fee: 0.06, feeAsset: 'USDT' });
    expect(res.order.exchangeOrderId).toBe('M1'); // the exchange's id, kept so the order can be cancelled and found again
  });

  it('places a limit sell with the price rounded to the symbol precision', async () => {
    const { venue, net } = make({
      'POST /api/v3/order': [{ body: { orderId: 'M2' } }],
      'GET /api/v3/order': [{ body: { orderId: 'M2', status: 'NEW', executedQty: '0', cummulativeQuoteQty: '0', price: '60000.5' } }],
    });
    const res = await venue.execute(order({ side: 'sell', type: 'limit', price: 60000.4987, size: 0.001 }));
    const post = net.posted()[0];
    expect(post.query.get('side')).toBe('SELL');
    expect(post.query.get('type')).toBe('LIMIT');
    expect(post.query.get('price')).toBe('60000.5');
    expect(post.query.get('quantity')).toBe('0.001');
    expect(res.order.status).toBe('submitted');
    expect(res.fill).toBeUndefined();
  });

  it('loads the symbol rules once and reuses them', async () => {
    const { venue, net } = make({
      'POST /api/v3/order': [{ body: { orderId: 'M1' } }],
      'GET /api/v3/order': [{ body: filledState }],
      'GET /api/v3/myTrades': [{ body: [] }],
    });
    await venue.execute(order());
    await venue.execute(order({ id: 'ord_2' }));
    expect(net.calls.filter((c) => c.path === '/api/v3/exchangeInfo')).toHaveLength(1);
  });

  it('sends nothing when the size is below the exchange step (not sent, definitive)', async () => {
    const { venue, net } = make({ 'POST /api/v3/order': [{ body: {} }] });
    const err = await venue.execute(order({ size: 0.0000004 })).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(net.posted()).toHaveLength(0);
    expect(venue.classifyError(err)).toBe('definitive');
  });

  it('sends nothing when the symbol rules cannot be loaded', async () => {
    const net = network({ 'GET /api/v3/exchangeInfo': [{ status: 500, body: { msg: 'down' } }], 'POST /api/v3/order': [{ body: {} }] });
    const venue = new MexcVenue({ fetchFn: net.fetchFn as never, now: () => 1, sleep: async () => undefined });
    venue.configureCredentials({ apiKey: 'k', apiSecret: 's' });
    const err = await venue.execute(order()).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(net.posted()).toHaveLength(0);
  });

  it('sends nothing when the exchange does not offer the order type for the symbol', async () => {
    const net = network({
      'GET /api/v3/exchangeInfo': [{ body: { symbols: [{ ...RULES.symbols[0], orderTypes: ['LIMIT'] }] } }],
      'POST /api/v3/order': [{ body: {} }],
    });
    const venue = new MexcVenue({ fetchFn: net.fetchFn as never, now: () => 1, sleep: async () => undefined });
    venue.configureCredentials({ apiKey: 'k', apiSecret: 's' });
    await expect(venue.execute(order())).rejects.toBeInstanceOf(OrderNotSentError);
    expect(net.posted()).toHaveLength(0);
  });

  it('treats an HTTP 4xx from the exchange as a definitive refusal and does not look the order up', async () => {
    const { venue, net } = make({ 'POST /api/v3/order': [{ status: 400, body: { code: 30002, msg: 'Min transaction volume' } }] });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toMatch(/MEXC POST \/api\/v3\/order -> HTTP 400/);
    expect(venue.classifyError(err)).toBe('definitive');
    expect(net.calls.filter((c) => c.method === 'GET' && c.path === '/api/v3/order')).toHaveLength(0);
  });

  it('resolves an unconfirmed placement by looking the order up by our own id', async () => {
    const { venue, net } = make({
      'POST /api/v3/order': [new Error('The operation was aborted due to timeout')],
      'GET /api/v3/order': [{ body: { ...filledState, orderId: 'M9' } }, { body: filledState }],
      'GET /api/v3/myTrades': [{ body: [] }],
    });
    const res = await venue.execute(order());
    const lookup = net.calls.find((c) => c.method === 'GET' && c.path === '/api/v3/order')!;
    expect(lookup.query.get('origClientOrderId')).toBe('ord_1700000000000_ab3de');
    expect(res.order.status).toBe('filled');
  });

  it('stays unconfirmed when the placement timed out and the lookup finds nothing', async () => {
    const { venue } = make({
      'POST /api/v3/order': [new Error('fetch failed')],
      'GET /api/v3/order': [{ status: 400, body: { code: -2013, msg: 'Order does not exist' } }],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toBe('fetch failed');
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('returns the order as submitted, never failed, when it was accepted but its state cannot be read', async () => {
    const { venue, sleep } = make({
      'POST /api/v3/order': [{ body: { orderId: 'M3' } }],
      'GET /api/v3/order': [new Error('fetch failed')],
    });
    const res = await venue.execute(order());
    expect(res.order.status).toBe('submitted');
    expect(res.order.filledSize).toBe(0);
    expect(sleep).toHaveBeenCalledTimes(2); // three tries, waiting between them
  });

  it('treats a 200 answer without an order id as unconfirmed, not as a refusal', async () => {
    const { venue } = make({ 'POST /api/v3/order': [{ body: { symbol: 'BTCUSDT' } }], 'GET /api/v3/order': [{ status: 400, body: {} }] });
    const err = await venue.execute(order()).catch((e) => e);
    expect(String(err.message)).toMatch(/without an order id/);
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('pauses signed calls after the exchange rejects the key, and lifts the pause with new credentials', async () => {
    const { venue, net } = make({
      'POST /api/v3/order': [{ status: 400, body: { code: 10072, msg: 'Api key info invalid' } }],
    });
    await venue.execute(order()).catch(() => undefined);
    const before = net.calls.length;
    const err = await venue.execute(order({ id: 'ord_2' })).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(String(err.message)).toMatch(/credentials were rejected/);
    expect(net.calls.length).toBe(before);
    venue.configureCredentials({ apiKey: 'new', apiSecret: 'new' });
    await venue.execute(order({ id: 'ord_3' })).catch(() => undefined);
    expect(net.calls.length).toBeGreaterThan(before);
  });
});

describe('MexcVenue read paths', () => {
  it('lists non-empty balances', async () => {
    const { venue } = make({
      'GET /api/v3/account': [{ body: { balances: [{ asset: 'BTC', free: '0.5', locked: '0' }, { asset: 'ETH', free: '0', locked: '0' }, { asset: 'USDT', free: '10', locked: '2.5' }] } }],
    });
    expect(await venue.getAccountBalance()).toEqual([
      { asset: 'BTC', free: 0.5, locked: 0 },
      { asset: 'USDT', free: 10, locked: 2.5 },
    ]);
  });

  it('cancels an order on the configured instrument', async () => {
    const { venue, net } = make({ 'DELETE /api/v3/order': [{ body: { symbol: 'BTCUSDT', orderId: 'M1', status: 'CANCELED' } }] });
    const res = await venue.cancel('M1');
    expect(res?.status).toBe('cancelled');
    const call = net.calls.find((c) => c.method === 'DELETE')!;
    expect(call.query.get('orderId')).toBe('M1');
    expect(call.query.get('symbol')).toBe('BTCUSDT');
  });

  it('returns null when a cancel or lookup fails', async () => {
    const { venue } = make({
      'DELETE /api/v3/order': [{ status: 400, body: {} }],
      'GET /api/v3/order': [{ status: 400, body: {} }],
    });
    expect(await venue.cancel('M1')).toBeNull();
    expect(await venue.getOrder('M1')).toBeNull();
  });

  it('maps open orders to domain orders', async () => {
    const { venue } = make({
      'GET /api/v3/openOrders': [{ body: [{ symbol: 'BTCUSDT', orderId: 'M5', side: 'BUY', type: 'LIMIT', origQty: '0.01', executedQty: '0', price: '59000', status: 'NEW', time: 1700000000000, updateTime: 1700000000500 }] }],
    });
    const open = await venue.getOpenOrders();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: 'M5', exchange: 'mexc', side: 'buy', type: 'limit', status: 'submitted', requestedSize: 0.01, symbol: 'BTCUSDT' });
  });
});

describe('MexcVenue.validateKey', () => {
  const creds = { apiKey: 'mx0testkey', apiSecret: 'testsecret' };

  it('accepts a trading key and says withdrawal permission could not be read when apiKeyInfo tells us nothing', async () => {
    const { venue } = make({
      'GET /api/v3/account': [{ body: { canTrade: true, permissions: ['SPOT'] } }],
      'POST /api/v3/apiKeyInfo': [{ status: 404, body: {} }],
    });
    expect(await venue.validateKey(creds)).toEqual({ spotTrading: true, withdrawalsEnabled: false, withdrawalsUnknown: true, ipRestricted: false });
  });

  it('accepts a key that cannot trade spot and reports it', async () => {
    const { venue } = make({ 'GET /api/v3/account': [{ body: { canTrade: false, permissions: ['SPOT'] } }], 'POST /api/v3/apiKeyInfo': [{ body: {} }] });
    expect(await venue.validateKey(creds)).toMatchObject({ spotTrading: false });
  });

  it.each([
    ['a withdraw flag set to true', { withdrawEnabled: true }],
    ['a permission list that names withdrawal', { permissions: ['SPOT_DEAL_READ', 'SPOT_WITHDRAW_WRITE'] }],
    ['a nested withdraw flag', { data: { perm: { withdraw: 'true' } } }],
  ])('accepts a key and reports that it can withdraw when apiKeyInfo shows %s', async (_label, info) => {
    const { venue } = make({ 'GET /api/v3/account': [{ body: { canTrade: true } }], 'POST /api/v3/apiKeyInfo': [{ body: info }] });
    expect(await venue.validateKey(creds)).toMatchObject({ spotTrading: true, withdrawalsEnabled: true, withdrawalsUnknown: false });
  });

  it('knows withdrawals are off when apiKeyInfo says so explicitly', async () => {
    const { venue } = make({ 'GET /api/v3/account': [{ body: { canTrade: true } }], 'POST /api/v3/apiKeyInfo': [{ body: { withdrawEnabled: false } }] });
    const p = await venue.validateKey(creds);
    expect(p.withdrawalsEnabled).toBe(false);
    expect(p.withdrawalsUnknown).toBe(false);
  });

  it('reports a rejected key with the exchange message, never the key', async () => {
    const { venue } = make({ 'GET /api/v3/account': [{ status: 400, body: { code: 10072, msg: 'Api key info invalid' } }] });
    const err = await venue.validateKey(creds).catch((e) => e);
    expect(err).toBeInstanceOf(KeyCheckError);
    expect(err.code).toBe('key_rejected');
    expect(err.message).toContain('Api key info invalid');
    expect(err.message).not.toContain('mx0testkey');
    expect(err.message).not.toContain('testsecret');
  });

  it('reports an unreachable exchange as such', async () => {
    const { venue } = make({ 'GET /api/v3/account': [new Error('fetch failed')] });
    await expect(venue.validateKey(creds)).rejects.toMatchObject({ code: 'exchange_unreachable' });
  });

  it('does not touch the configured credentials or the auth pause', async () => {
    const { venue } = make({ 'GET /api/v3/account': [{ status: 400, body: { code: 10072, msg: 'bad' } }] });
    await venue.validateKey({ apiKey: 'other', apiSecret: 'other' }).catch(() => undefined);
    expect(venue.isConfigured).toBe(true);
  });
});

describe('MexcVenue read paths for any symbol', () => {
  const ethRow = (id: string) => ({ symbol: 'ETHUSDT', orderId: id, side: 'BUY', type: 'LIMIT', origQty: '1', executedQty: '0', price: '2000', status: 'NEW', time: 1700000000000, updateTime: 1700000000500 });

  it('cancels and looks up an order on the symbol it is given', async () => {
    const { venue, net } = make({
      'DELETE /api/v3/order': [{ body: { symbol: 'ETHUSDT', orderId: 'M9', status: 'CANCELED' } }],
      'GET /api/v3/order': [{ body: ethRow('M9') }],
    });
    const cancelled = await venue.cancel('M9', 'ETHUSDT');
    expect(cancelled).toMatchObject({ status: 'cancelled', symbol: 'ETHUSDT', route: 'ETHUSDT' });
    expect(net.calls.find((c) => c.method === 'DELETE')!.query.get('symbol')).toBe('ETHUSDT');
    expect((await venue.getOrder('M9', 'ETHUSDT'))?.symbol).toBe('ETHUSDT');
    expect(net.calls.find((c) => c.method === 'GET' && c.path === '/api/v3/order')!.query.get('symbol')).toBe('ETHUSDT');
  });

  it('lists open orders for each symbol it is asked about and skips one that fails', async () => {
    const { venue, net } = make({ 'GET /api/v3/openOrders': [{ body: [ethRow('M5')] }, { status: 500, body: {} }] });
    const open = await venue.getOpenOrders(undefined, ['ETHUSDT', 'SOLUSDT']);
    expect(open.map((o) => o.id)).toEqual(['M5']);
    expect(net.calls.filter((c) => c.path === '/api/v3/openOrders').map((c) => c.query.get('symbol'))).toEqual(['ETHUSDT', 'SOLUSDT']);
  });

  it('sends nothing for a symbol that is not in the plain form', async () => {
    const { venue, net } = make({});
    expect(await venue.cancel('M9', 'eth/usdt')).toBeNull();
    expect(await venue.getOrder('M9', 'eth/usdt')).toBeNull();
    expect(net.calls).toHaveLength(0);
  });
});
