import { buildSignedQuery, signQuery } from './binance-signing';

// Example from Binance's public API docs (signed POST /api/v3/order).
// The expected signature was also reproduced independently with `openssl dgst -sha256 -hmac`.
const DOC_SECRET = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';
const DOC_QUERY =
  'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559';
const DOC_SIGNATURE = 'c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71';

describe('binance-signing', () => {
  it('reproduces the signature published in the Binance documentation', () => {
    expect(signQuery(DOC_SECRET, DOC_QUERY)).toBe(DOC_SIGNATURE);
  });

  it('injects recvWindow and timestamp, then signs the exact query string', () => {
    const signed = buildSignedQuery('secret', { symbol: 'BTCUSDT', side: 'BUY' }, 1700000000000);
    const [query, signature] = signed.split('&signature=');
    expect(query).toBe('recvWindow=5000&symbol=BTCUSDT&side=BUY&timestamp=1700000000000');
    expect(signature).toBe(signQuery('secret', query));
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
  });

  it('lets a caller override recvWindow but never the timestamp', () => {
    const signed = buildSignedQuery('secret', { recvWindow: '1000', timestamp: '1' }, 1700000000000);
    expect(signed).toContain('recvWindow=1000');
    expect(signed).toContain('timestamp=1700000000000');
    expect(signed).not.toContain('timestamp=1&');
  });

  it('never leaks the secret into the signed query', () => {
    const signed = buildSignedQuery('super-secret-value', { symbol: 'BTCUSDT' }, 1700000000000);
    expect(signed).not.toContain('super-secret-value');
  });
});
