import { venueRequest } from './http';

const res = (status: number, body: string) => ({ ok: status >= 200 && status < 300, status, text: async () => body });

describe('venueRequest', () => {
  it('returns the parsed JSON of a successful call and passes a timeout signal', async () => {
    const fetchFn = jest.fn(async (_url: string, _init: any) => res(200, '{"orderId":"1"}'));
    const out = await venueRequest(fetchFn, 'MEXC', 'POST', '/api/v3/order', 'https://x/y', { a: 'b' });
    expect(out).toEqual({ orderId: '1' });
    const init = fetchFn.mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ a: 'b' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('throws a message the shared classifier understands for a non-2xx answer', async () => {
    const fetchFn = jest.fn(async () => res(400, '{"code":10072,"msg":"Api key info invalid"}'));
    await expect(venueRequest(fetchFn, 'MEXC', 'GET', '/api/v3/account', 'https://x')).rejects.toThrow(
      'MEXC GET /api/v3/account -> HTTP 400: {"code":10072,"msg":"Api key info invalid"}',
    );
  });

  it('turns a 2xx with an unreadable body into an error that is NOT a definitive refusal', async () => {
    const fetchFn = jest.fn(async () => res(200, '<html>oops</html>'));
    await expect(venueRequest(fetchFn, 'OKX', 'POST', '/x', 'https://x')).rejects.toThrow(/unreadable response/);
    await expect(venueRequest(fetchFn, 'OKX', 'POST', '/x', 'https://x')).rejects.not.toThrow(/HTTP 4\d\d/);
  });

  it('lets a network failure through unchanged (unconfirmed)', async () => {
    const fetchFn = jest.fn(async () => {
      throw new Error('fetch failed');
    });
    await expect(venueRequest(fetchFn, 'KuCoin', 'GET', '/x', 'https://x')).rejects.toThrow('fetch failed');
  });
});
