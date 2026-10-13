import { buildForwardHeaders, buildTargetUrl, isAllowedPrefix, isSafeSegment, proxyToBackend } from './backend-proxy';

describe('buildForwardHeaders', () => {
  it('forwards the real client IP set by nginx, plus accept and content-type, and nothing else', () => {
    const h = buildForwardHeaders(
      new Headers({
        'x-real-ip': '203.0.113.9',
        'content-type': 'application/json',
        accept: 'application/json',
        cookie: 'a=b',
        authorization: 'x',
      }),
    );
    expect(h).toEqual({ 'x-real-ip': '203.0.113.9', 'content-type': 'application/json', accept: 'application/json' });
  });
  it('omits headers that are absent', () => {
    expect(buildForwardHeaders(new Headers())).toEqual({ accept: 'application/json' });
  });
});

describe('buildTargetUrl', () => {
  it('joins the backend base, /api, the encoded segments and the query string', () => {
    expect(buildTargetUrl('http://127.0.0.1:3100', ['trades', 'cancel', 'a b'], '?x=1')).toBe(
      'http://127.0.0.1:3100/api/trades/cancel/a%20b?x=1',
    );
  });
  it('tolerates a trailing slash on the base and no query', () => {
    expect(buildTargetUrl('http://h:1/', ['settings', 'exchange'], '')).toBe('http://h:1/api/settings/exchange');
  });
});

describe('isSafeSegment', () => {
  it.each(['orders', 'cancel', 'ord_123', 'a b', 'BTCUSDT'])('accepts %p', (s) => expect(isSafeSegment(s)).toBe(true));
  it.each(['', '.', '..', 'a/b', 'a\\b', '../risk'])('rejects %p', (s) => expect(isSafeSegment(s)).toBe(false));
});

describe('proxyToBackend path safety', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('refuses dot-segment traversal out of an allowed prefix without calling the backend', async () => {
    const f = jest.fn();
    global.fetch = f as never;
    const res = await proxyToBackend(new Request('http://ui/api/trades/x'), 'trades', ['..', 'risk']);
    expect(res.status).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });

  it('refuses an unknown prefix without calling the backend', async () => {
    const f = jest.fn();
    global.fetch = f as never;
    const res = await proxyToBackend(new Request('http://ui/api/risk/x'), 'risk', ['limits']);
    expect(res.status).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });

  it('forwards a valid request and passes the structured error body and status through', async () => {
    const f = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'exchange_not_connected', message: 'Connect Binance' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    );
    global.fetch = f as never;
    const res = await proxyToBackend(
      new Request('http://ui/api/trades/place', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.9', cookie: 'secret=1' },
        body: '{"symbol":"BTCUSDT"}',
      }),
      'trades',
      ['place'],
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ code: 'exchange_not_connected', message: 'Connect Binance' });
    const [url, init] = f.mock.calls[0];
    expect(url).toMatch(/\/api\/trades\/place$/);
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"symbol":"BTCUSDT"}');
    expect(init.headers['x-real-ip']).toBe('203.0.113.9');
    expect(init.headers.cookie).toBeUndefined();
  });

  it('answers 502 backend_unavailable when the backend cannot be reached', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('fetch failed')) as never;
    const res = await proxyToBackend(new Request('http://ui/api/settings/exchange'), 'settings', ['exchange']);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: 'backend_unavailable' });
  });
});

describe('isAllowedPrefix', () => {
  it.each(['settings', 'execution', 'trades', 'portfolio', 'analytics', 'instruments', 'market', 'scanner', 'trader', 'data', 'history'])('allows %s', (p) => expect(isAllowedPrefix(p)).toBe(true));
  it.each(['risk', 'auto-trade', 'reports', '..', '', 'stream'])('rejects %p', (p) => expect(isAllowedPrefix(p)).toBe(false));
});
