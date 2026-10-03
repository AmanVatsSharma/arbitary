import { ApiError, apiFetch, toApiError } from './api';

const reply = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  text: async () => (body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
});

describe('toApiError', () => {
  it('keeps the backend code, message and violations', () => {
    const e = toApiError(422, { code: 'order_limits_exceeded', message: 'too big', violations: ['a', 'b'] });
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 422, code: 'order_limits_exceeded', message: 'too big', violations: ['a', 'b'] });
  });
  it('falls back to the legacy {error} shape', () => {
    expect(toApiError(500, { error: 'boom' }).message).toBe('boom');
  });
  it('invents sensible codes from the status when the body has none', () => {
    expect(toApiError(404, null).code).toBe('not_found');
    expect(toApiError(503, null).code).toBe('server_error');
    expect(toApiError(400, null).code).toBe('request_failed');
  });
  it('uses raw text when the body is not JSON, truncated', () => {
    expect(toApiError(502, null, 'x'.repeat(500)).message.length).toBe(200);
  });
  it('ignores non-string violations', () => {
    expect(toApiError(422, { violations: ['ok', 3, null] }).violations).toEqual(['ok']);
  });
});

describe('apiFetch', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('returns parsed JSON on success and never caches', async () => {
    const f = jest.fn().mockResolvedValue(reply(200, { a: 1 }));
    global.fetch = f as never;
    expect(await apiFetch('/api/x')).toEqual({ a: 1 });
    expect(f.mock.calls[0][1]).toMatchObject({ cache: 'no-store' });
  });
  it('returns null for an empty body', async () => {
    global.fetch = jest.fn().mockResolvedValue(reply(200, null)) as never;
    expect(await apiFetch('/api/x')).toBeNull();
  });
  it('sends JSON with a content type when `json` is given', async () => {
    const f = jest.fn().mockResolvedValue(reply(200, {}));
    global.fetch = f as never;
    await apiFetch('/api/x', { method: 'PUT', json: { k: 'v' } });
    const [, init] = f.mock.calls[0];
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe('{"k":"v"}');
  });
  it('throws a structured ApiError for HTTP errors', async () => {
    global.fetch = jest.fn().mockResolvedValue(reply(409, { code: 'exchange_not_connected', message: 'Connect Binance' })) as never;
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ status: 409, code: 'exchange_not_connected' });
  });
  it('maps a network failure to code network_error', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('fetch failed')) as never;
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ status: 0, code: 'network_error' });
  });
  it('rethrows aborts untouched so callers can ignore them', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    global.fetch = jest.fn().mockRejectedValue(abort) as never;
    await expect(apiFetch('/api/x')).rejects.toBe(abort);
  });
});
