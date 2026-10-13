import type { Order } from '@arb-monitor/shared-types';
import { OrderNotSentError } from '../venue';
import { BitgetVenue } from './bitget-venue';

/*
 * Bitget's public endpoints were captured live (2026-10-13). Its signed endpoints were checked live only as far as a key
 * can be: every path exists (orderInfo is case-sensitive) and a bad key is answered with HTTP 400 and code 40006 or 40037.
 * The shapes of the signed answers come from Bitget's own documentation, so the first real order is the real test.
 */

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
  return { fetchFn, calls, posted: () => calls.filter((c) => c.method === 'POST' && c.path === '/api/v2/spot/trade/place-order') };
}

const ok = (data: unknown): Reply => ({ body: { code: '00000', msg: 'success', requestTime: 1700000000000, data } });
const fail = (code: string, msg: string, status = 400): Reply => ({ status, body: { code, msg, requestTime: 1700000000000, data: null } });

const RULES = ok([{ symbol: 'BTCUSDT', baseCoin: 'BTC', quoteCoin: 'USDT', minTradeAmount: '0', minTradeUSDT: '1', pricePrecision: '2', quantityPrecision: '6', status: 'online' }]);
const TICKER = ok([{ symbol: 'BTCUSDT', bidPr: '83599.9', askPr: '83600', lastPr: '83600' }]);
const placedOk = ok({ orderId: 'O1', clientOid: 'ord1700000000000ab3de' });

const order = (over: Partial<Order> = {}): Order => ({
  id: 'ord_1700000000000_ab3de',
  exchange: 'bitget',
  symbol: 'BTCUSDT',
  side: 'sell',
  type: 'market',
  size: 0.00006,
  status: 'pending',
  requestedSize: 0.00006,
  filledSize: 0,
  createdAt: '2026-10-13T00:00:00.000Z',
  updatedAt: '2026-10-13T00:00:00.000Z',
  fills: [],
  ...over,
});

const filledRow = {
  symbol: 'BTCUSDT', orderId: 'O1', clientOid: 'ord1700000000000ab3de', price: '0', size: '0.00006', orderType: 'market', side: 'sell',
  status: 'filled', priceAvg: '83600', baseVolume: '0.00006', quoteVolume: '5.016', cTime: '1700000000000', uTime: '1700000000100',
  feeDetail: '{"newFees":{"c":0,"d":0,"deduction":false,"r":-0.005016,"t":-0.005016,"totalDeductionFee":0}}',
  baseCoin: 'BTC', quoteCoin: 'USDT',
};
const CREDS = { apiKey: 'bgkey', apiSecret: 'BGSECRET', passphrase: 'bgpass' };

function make(table: Record<string, Reply[]>) {
  const net = network({
    'GET /api/v2/spot/public/symbols': [RULES],
    'GET /api/v2/spot/market/tickers': [TICKER],
    ...table,
  });
  const sleep = jest.fn(async (_ms: number) => undefined);
  const venue = new BitgetVenue({ fetchFn: net.fetchFn as never, now: () => 1_700_000_000_000, sleep });
  venue.configureCredentials(CREDS);
  return { venue, net, sleep };
}

describe('BitgetVenue identity and credentials', () => {
  it('identifies itself and is configured only with a key, a secret and a passphrase', () => {
    const v = new BitgetVenue({ fetchFn: jest.fn() as never });
    expect(v.id).toBe('bitget');
    expect(v.label).toBe('Bitget');
    v.configureCredentials({ apiKey: 'k', apiSecret: 's' });
    expect(v.isConfigured).toBe(false);
    v.configureCredentials(CREDS);
    expect(v.isConfigured).toBe(true);
    v.clearCredentials();
    expect(v.isConfigured).toBe(false);
  });

  it('refuses to execute without credentials, and that counts as not sent', async () => {
    const v = new BitgetVenue({ fetchFn: jest.fn() as never });
    const err = await v.execute(order()).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(v.classifyError(err)).toBe('definitive');
  });
});

describe('BitgetVenue.execute', () => {
  it('places a spot market sell in base units, with a letters-and-digits clientOid, then reads back fill and fee', async () => {
    const { venue, net } = make({ 'POST /api/v2/spot/trade/place-order': [placedOk], 'GET /api/v2/spot/trade/orderInfo': [ok([filledRow])] });
    const res = await venue.execute(order());
    const post = net.posted()[0];
    expect(JSON.parse(post.body as string)).toEqual({
      symbol: 'BTCUSDT', side: 'sell', orderType: 'market', force: 'gtc', size: '0.00006', clientOid: 'ord1700000000000ab3de',
    });
    expect(post.headers['ACCESS-KEY']).toBe('bgkey');
    expect(post.headers['ACCESS-SIGN']).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(post.headers['ACCESS-PASSPHRASE']).toBe('bgpass');
    expect(post.headers['ACCESS-TIMESTAMP']).toBe('1700000000000');
    const read = net.calls.find((c) => c.method === 'GET' && c.path === '/api/v2/spot/trade/orderInfo')!;
    expect(read.query.get('orderId')).toBe('O1');

    expect(res.order.status).toBe('filled');
    expect(res.order.exchange).toBe('bitget');
    expect(res.order.type).toBe('market');
    expect(res.order.avgFillPrice).toBe(83600);
    expect(res.order.filledSize).toBe(0.00006);
    expect(res.fill).toMatchObject({ orderId: 'O1', exchange: 'bitget', side: 'sell', size: 0.00006, price: 83600, fee: 0.005016, feeAsset: 'USDT' });
    expect(res.order.exchangeOrderId).toBe('O1');
  });

  it('places a market BUY as an immediate-or-cancel limit order at a capped price, because Bitget sizes a market buy in USDT, not in coins', async () => {
    const { venue, net } = make({
      'POST /api/v2/spot/trade/place-order': [placedOk],
      'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, side: 'buy', orderType: 'limit', price: '84436', priceAvg: '83600' }])],
    });
    const res = await venue.execute(order({ side: 'buy' }));
    // The cap is 1% above the best ask (83600), rounded up to the 0.01 tick: it protects against a runaway fill and keeps the size exact.
    expect(JSON.parse(net.posted()[0].body as string)).toEqual({
      symbol: 'BTCUSDT', side: 'buy', orderType: 'limit', force: 'ioc', price: '84436', size: '0.00006', clientOid: 'ord1700000000000ab3de',
    });
    expect(res.order.type).toBe('market');
    expect(res.order.status).toBe('filled');
    expect(res.order.avgFillPrice).toBe(83600);
    expect(res.fill).toMatchObject({ side: 'buy', feeAsset: 'BTC' });
  });

  it('reports an immediate-or-cancel buy that only partly filled as partially filled, and one that did not fill as cancelled', async () => {
    const part = make({
      'POST /api/v2/spot/trade/place-order': [placedOk],
      'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, side: 'buy', status: 'cancelled', baseVolume: '0.00002' }])],
    });
    const p = await part.venue.execute(order({ side: 'buy' }));
    expect(p.order.status).toBe('partially_filled');
    expect(p.order.filledSize).toBe(0.00002);
    const none = make({
      'POST /api/v2/spot/trade/place-order': [placedOk],
      'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, side: 'buy', status: 'cancelled', baseVolume: '0', priceAvg: '0' }])],
    });
    const n = await none.venue.execute(order({ side: 'buy' }));
    expect(n.order.status).toBe('cancelled');
    expect(n.fill).toBeUndefined();
  });

  it('places a limit order as good-till-cancelled, with the price on the tick and the size on the step', async () => {
    const { venue, net } = make({
      'POST /api/v2/spot/trade/place-order': [placedOk],
      'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, status: 'live', baseVolume: '0', priceAvg: '0', price: '79400', orderType: 'limit', side: 'buy' }])],
    });
    const res = await venue.execute(order({ side: 'buy', type: 'limit', price: 79400.004, size: 0.0000619 }));
    expect(JSON.parse(net.posted()[0].body as string)).toEqual({
      symbol: 'BTCUSDT', side: 'buy', orderType: 'limit', force: 'gtc', price: '79400', size: '0.000061', clientOid: 'ord1700000000000ab3de',
    });
    expect(res.order.status).toBe('submitted');
    expect(res.order.type).toBe('limit');
    expect(res.fill).toBeUndefined();
  });

  it('maps live, partially filled, filled and cancelled-after-partial states', async () => {
    const part = make({ 'POST /api/v2/spot/trade/place-order': [placedOk], 'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, status: 'partially_filled', baseVolume: '0.00003' }])] });
    expect((await part.venue.execute(order({ type: 'limit', price: 83000 }))).order.status).toBe('partially_filled');
    const cancelled = make({ 'POST /api/v2/spot/trade/place-order': [placedOk], 'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, status: 'cancelled', baseVolume: '0.00003' }])] });
    expect((await cancelled.venue.execute(order({ type: 'limit', price: 83000 }))).order.status).toBe('partially_filled');
    const none = make({ 'POST /api/v2/spot/trade/place-order': [placedOk], 'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, status: 'cancelled', baseVolume: '0' }])] });
    expect((await none.venue.execute(order({ type: 'limit', price: 83000 }))).order.status).toBe('cancelled');
    const neu = make({ 'POST /api/v2/spot/trade/place-order': [placedOk], 'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, status: 'new', baseVolume: '0' }])] });
    expect((await neu.venue.execute(order({ type: 'limit', price: 83000 }))).order.status).toBe('submitted');
  });

  it('waits a moment for a market order that is not final yet, but not for a limit order that is meant to rest', async () => {
    const market = make({
      'POST /api/v2/spot/trade/place-order': [placedOk],
      'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, status: 'live', baseVolume: '0', priceAvg: '0' }]), ok([filledRow])],
    });
    const res = await market.venue.execute(order());
    expect(res.order.status).toBe('filled');
    expect(market.sleep).toHaveBeenCalledTimes(1);
    const limit = make({
      'POST /api/v2/spot/trade/place-order': [placedOk],
      'GET /api/v2/spot/trade/orderInfo': [ok([{ ...filledRow, status: 'live', baseVolume: '0', priceAvg: '0', orderType: 'limit' }])],
    });
    expect((await limit.venue.execute(order({ type: 'limit', price: 83000 }))).order.status).toBe('submitted');
    expect(limit.sleep).not.toHaveBeenCalled();
  });

  it('loads the symbol rules once, however many orders follow', async () => {
    const { venue, net } = make({ 'POST /api/v2/spot/trade/place-order': [placedOk], 'GET /api/v2/spot/trade/orderInfo': [ok([filledRow])] });
    await venue.execute(order());
    await venue.execute(order({ id: 'ord_1700000000001_zz9yy' }));
    expect(net.calls.filter((c) => c.path === '/api/v2/spot/public/symbols')).toHaveLength(1);
  });

  it('sends nothing for a size below the minimum, a value under the minimum notional, a halted symbol, unreadable rules or a non-USDT symbol', async () => {
    const tiny = make({});
    await expect(tiny.venue.execute(order({ size: 0.0000001 }))).rejects.toBeInstanceOf(OrderNotSentError);
    // 0.00001 BTC is a legal size but worth $0.84: below Bitget's $1 minimum.
    await expect(tiny.venue.execute(order({ size: 0.00001 }))).rejects.toThrow(/minimum/i);
    expect(tiny.net.posted()).toHaveLength(0);

    const halted = make({ 'GET /api/v2/spot/public/symbols': [ok([{ ...(RULES as { body: { data: object[] } }).body.data[0], status: 'halt' }])] });
    await expect(halted.venue.execute(order())).rejects.toThrow(/halt/i);
    expect(halted.net.posted()).toHaveLength(0);

    const unreadable = make({ 'GET /api/v2/spot/public/symbols': [ok([{ symbol: 'BTCUSDT', status: 'online', pricePrecision: 'x' }])] });
    await expect(unreadable.venue.execute(order())).rejects.toBeInstanceOf(OrderNotSentError);
    const down = make({ 'GET /api/v2/spot/public/symbols': [new Error('network down')] });
    await expect(down.venue.execute(order())).rejects.toBeInstanceOf(OrderNotSentError);

    const eth = make({});
    await expect(eth.venue.execute(order({ symbol: 'ETHBTC' }))).rejects.toBeInstanceOf(OrderNotSentError);
    expect(eth.net.posted()).toHaveLength(0);
  });

  it('sends nothing for a market buy when the best ask cannot be read (no price to cap it with)', async () => {
    const { venue, net } = make({ 'GET /api/v2/spot/market/tickers': [ok([{ symbol: 'BTCUSDT', bidPr: '0', askPr: '0' }])] });
    await expect(venue.execute(order({ side: 'buy' }))).rejects.toBeInstanceOf(OrderNotSentError);
    expect(net.posted()).toHaveLength(0);
  });

  it('treats a refusal in the answer (any code but 00000, on a 400 or a 200) as definitive, without a lookup', async () => {
    const a = make({ 'POST /api/v2/spot/trade/place-order': [fail('43012', 'Insufficient balance')] });
    const errA = await a.venue.execute(order()).catch((e) => e);
    expect(a.venue.classifyError(errA)).toBe('definitive');
    expect(a.net.calls.some((c) => c.path === '/api/v2/spot/trade/orderInfo')).toBe(false);

    const b = make({ 'POST /api/v2/spot/trade/place-order': [{ status: 200, body: { code: '43012', msg: 'Insufficient balance', data: null } }] });
    expect(b.venue.classifyError(await b.venue.execute(order()).catch((e) => e))).toBe('definitive');
  });

  it('treats a server-side error code or an unknown error as unconfirmed, because the order may have reached the engine', async () => {
    for (const code of ['40010', '45001', '50001']) {
      const t = make({
        'POST /api/v2/spot/trade/place-order': [{ status: 200, body: { code, msg: 'busy', data: null } }],
        'GET /api/v2/spot/trade/orderInfo': [fail('00404', 'not found', 400)],
      });
      const err = await t.venue.execute(order()).catch((e) => e);
      expect(t.venue.classifyError(err)).toBe('unconfirmed');
    }
  });

  it('treats an HTTP 4xx as definitive and an HTTP 5xx as unconfirmed', async () => {
    const four = make({ 'POST /api/v2/spot/trade/place-order': [{ status: 403, body: { msg: 'forbidden' } }] });
    expect(four.venue.classifyError(await four.venue.execute(order()).catch((e) => e))).toBe('definitive');
    const five = make({ 'POST /api/v2/spot/trade/place-order': [{ status: 502, body: {} }], 'GET /api/v2/spot/trade/orderInfo': [fail('00404', 'not found')] });
    expect(five.venue.classifyError(await five.venue.execute(order()).catch((e) => e))).toBe('unconfirmed');
  });

  it('resolves an unconfirmed placement by looking the order up by clientOid, and carries on', async () => {
    const { venue, net } = make({
      'POST /api/v2/spot/trade/place-order': [new Error('timeout')],
      'GET /api/v2/spot/trade/orderInfo': [ok([filledRow])],
    });
    const res = await venue.execute(order());
    const lookup = net.calls.find((c) => c.path === '/api/v2/spot/trade/orderInfo')!;
    expect(lookup.query.get('clientOid')).toBe('ord1700000000000ab3de');
    expect(res.order.status).toBe('filled');
  });

  it('stays unconfirmed when the placement timed out and the lookup finds nothing', async () => {
    const { venue } = make({
      'POST /api/v2/spot/trade/place-order': [new Error('timeout')],
      'GET /api/v2/spot/trade/orderInfo': [ok([])],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('returns the order as submitted, never failed, when it was accepted but its state cannot be read', async () => {
    const { venue } = make({
      'POST /api/v2/spot/trade/place-order': [placedOk],
      'GET /api/v2/spot/trade/orderInfo': [new Error('timeout')],
    });
    const res = await venue.execute(order({ type: 'limit', price: 83000 }));
    expect(res.order.status).toBe('submitted');
    expect(res.fill).toBeUndefined();
  });

  it('treats an accepted answer without an order id as unconfirmed', async () => {
    const { venue } = make({
      'POST /api/v2/spot/trade/place-order': [ok({ clientOid: 'x' })],
      'GET /api/v2/spot/trade/orderInfo': [ok([])],
    });
    const err = await venue.execute(order()).catch((e) => e);
    expect(venue.classifyError(err)).toBe('unconfirmed');
  });

  it('pauses signed calls after Bitget rejects the key (code 40006 or 40037), and lifts the pause with new credentials', async () => {
    const t = { now: 1_700_000_000_000 };
    const net = network({
      'GET /api/v2/spot/public/symbols': [RULES],
      'GET /api/v2/spot/market/tickers': [TICKER],
      'POST /api/v2/spot/trade/place-order': [fail('40037', 'Apikey does not exist'), placedOk],
      'GET /api/v2/spot/trade/orderInfo': [ok([filledRow])],
    });
    const venue = new BitgetVenue({ fetchFn: net.fetchFn as never, now: () => t.now, sleep: async () => undefined });
    venue.configureCredentials(CREDS);
    await expect(venue.execute(order())).rejects.toThrow(/40037/);
    const paused = await venue.execute(order()).catch((e) => e);
    expect(paused).toBeInstanceOf(OrderNotSentError);
    expect(String(paused.message)).toMatch(/paused/i);
    expect(net.posted()).toHaveLength(1);
    venue.configureCredentials(CREDS);
    expect((await venue.execute(order())).order.status).toBe('filled');
  });
});

describe('BitgetVenue read paths', () => {
  it('lists non-empty balances: available is free, frozen and locked are locked, coins in capitals', async () => {
    const { venue, net } = make({
      'GET /api/v2/spot/account/assets': [ok([
        { coin: 'usdt', available: '500.5', frozen: '0', locked: '1.5', limitAvailable: '0', uTime: '1' },
        { coin: 'BTC', available: '0', frozen: '0', locked: '0' },
        { coin: 'eth', available: '0.25', frozen: '0.05', locked: '0' },
      ])],
    });
    expect(await venue.getAccountBalance()).toEqual([
      { asset: 'USDT', free: 500.5, locked: 1.5 },
      { asset: 'ETH', free: 0.25, locked: 0.05 },
    ]);
    expect(net.calls.find((c) => c.path === '/api/v2/spot/account/assets')!.query.get('assetType')).toBe('hold_only');
  });

  it('returns no balances rather than failing when the read fails', async () => {
    const { venue } = make({ 'GET /api/v2/spot/account/assets': [new Error('down')] });
    expect(await venue.getAccountBalance()).toEqual([]);
  });

  it('cancels an order on the symbol it is given', async () => {
    const { venue, net } = make({ 'POST /api/v2/spot/trade/cancel-order': [ok({ orderId: 'O9', clientOid: '' })] });
    const res = await venue.cancel('O9', 'ETHUSDT');
    expect(JSON.parse(net.calls.find((c) => c.path === '/api/v2/spot/trade/cancel-order')!.body as string)).toEqual({ symbol: 'ETHUSDT', orderId: 'O9' });
    expect(res).toMatchObject({ id: 'O9', exchange: 'bitget', symbol: 'ETHUSDT', status: 'cancelled' });
  });

  it('returns null when a cancel is refused or a lookup fails', async () => {
    const { venue } = make({
      'POST /api/v2/spot/trade/cancel-order': [fail('43001', 'The order does not exist')],
      'GET /api/v2/spot/trade/orderInfo': [new Error('down')],
    });
    expect(await venue.cancel('O9')).toBeNull();
    expect(await venue.getOrder('O9')).toBeNull();
  });

  it('looks an order up on the default symbol and maps it to a domain order', async () => {
    const { venue, net } = make({ 'GET /api/v2/spot/trade/orderInfo': [ok([filledRow])] });
    const o = await venue.getOrder('O1');
    expect(net.calls.find((c) => c.path === '/api/v2/spot/trade/orderInfo')!.query.get('orderId')).toBe('O1');
    expect(o).toMatchObject({ id: 'O1', exchange: 'bitget', symbol: 'BTCUSDT', side: 'sell', status: 'filled', filledSize: 0.00006, avgFillPrice: 83600 });
  });

  it('maps open orders to domain orders, with the order price and capitals in the symbol', async () => {
    const { venue, net } = make({
      'GET /api/v2/spot/trade/unfilled-orders': [ok([
        { symbol: 'btcusdt', orderId: 'O5', clientOid: 'c', priceAvg: '79400', size: '0.00006', orderType: 'limit', side: 'buy', status: 'live', baseVolume: '0', cTime: '1700000000000', uTime: '1700000000000' },
      ])],
    });
    const open = await venue.getOpenOrders();
    expect(net.calls.find((c) => c.path === '/api/v2/spot/trade/unfilled-orders')!.query.get('symbol')).toBe('BTCUSDT');
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: 'O5', exchange: 'bitget', symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.00006, price: 79400, status: 'submitted', filledSize: 0 });
  });

  it('lists open orders for each symbol it is asked about and skips one that fails', async () => {
    const { venue, net } = make({
      'GET /api/v2/spot/trade/unfilled-orders': [
        ok([{ symbol: 'ETHUSDT', orderId: 'E1', priceAvg: '2000', size: '1', orderType: 'limit', side: 'sell', status: 'live', baseVolume: '0', cTime: '1', uTime: '1' }]),
        new Error('down'),
      ],
    });
    const open = await venue.getOpenOrders('bitget', ['ETHUSDT', 'SOLUSDT']);
    expect(open.map((o) => o.id)).toEqual(['E1']);
    expect(net.calls.filter((c) => c.path === '/api/v2/spot/trade/unfilled-orders').map((c) => c.query.get('symbol'))).toEqual(['ETHUSDT', 'SOLUSDT']);
  });

  it('sends nothing for a symbol that is not USDT-quoted', async () => {
    const { venue, net } = make({});
    expect(await venue.cancel('O1', 'ETHBTC')).toBeNull();
    expect(await venue.getOrder('O1', 'ETHBTC')).toBeNull();
    expect(net.calls.filter((c) => c.method === 'POST' || c.path === '/api/v2/spot/trade/orderInfo')).toHaveLength(0);
  });
});

describe('BitgetVenue.validateKey', () => {
  it('accepts a working key, reads the IP allowlist, and says withdrawal permission cannot be read', async () => {
    const { venue, net } = make({ 'GET /api/v2/spot/account/info': [ok({ userId: '1', ips: '203.0.113.9', authorities: ['cpor', 'coor'], traderType: 'not_trader' })] });
    expect(await venue.validateKey(CREDS)).toEqual({ spotTrading: true, withdrawalsEnabled: false, withdrawalsUnknown: true, ipRestricted: true });
    expect(net.calls[0].headers['ACCESS-PASSPHRASE']).toBe('bgpass');
  });

  it('reports a key without an IP allowlist as not restricted', async () => {
    const { venue } = make({ 'GET /api/v2/spot/account/info': [ok({ userId: '1', ips: '', authorities: [] })] });
    expect((await venue.validateKey(CREDS)).ipRestricted).toBe(false);
  });

  it('reports a rejected key with Bitget\'s message, never the key, secret or passphrase', async () => {
    const { venue } = make({ 'GET /api/v2/spot/account/info': [fail('40037', 'Apikey does not exist')] });
    const err = await venue.validateKey(CREDS).catch((e) => e);
    expect(err.code).toBe('key_rejected');
    expect(err.message).toContain('Apikey does not exist');
    for (const secret of ['bgkey', 'BGSECRET', 'bgpass']) expect(err.message).not.toContain(secret);
  });

  it('reports an unreachable exchange, and does not touch the configured credentials or the auth pause', async () => {
    const { venue } = make({ 'GET /api/v2/spot/account/info': [new Error('network down')] });
    const err = await venue.validateKey({ apiKey: 'other', apiSecret: 'other', passphrase: 'p' }).catch((e) => e);
    expect(err.code).toBe('exchange_unreachable');
    expect(venue.isConfigured).toBe(true);
  });
});
