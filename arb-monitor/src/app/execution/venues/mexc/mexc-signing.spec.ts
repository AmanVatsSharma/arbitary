import { buildMexcSignedQuery } from './mexc-signing';

describe('buildMexcSignedQuery', () => {
  it('signs the exact query string with HMAC-SHA256 hex and appends the signature last', () => {
    // Expected values computed independently with Python hmac and OpenSSL for the same documented algorithm.
    const q = buildMexcSignedQuery(
      'test-secret',
      { symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', quantity: '0.001', price: '60000.5' },
      1700000000000,
    );
    expect(q).toBe(
      'symbol=BTCUSDT&side=BUY&type=LIMIT&quantity=0.001&price=60000.5&recvWindow=5000&timestamp=1700000000000' +
        '&signature=0da5d5b86f34fb32a1cf4c7864588ff0ba0b0c06034952d7c85856cb82f2bd22',
    );
  });

  it('percent-encodes values and writes ( ) as %28 %29, as MEXC\'s own client does, before signing', () => {
    const q = buildMexcSignedQuery('test-secret', { symbol: 'BTCUSDT', newClientOrderId: 'ord_1_a(b)' }, 1700000000000);
    expect(q).toContain('newClientOrderId=ord_1_a%28b%29');
    expect(q.endsWith('&signature=1fd181b571eba149d7103c06dff4b68710661dc8acd16d3d07671e595d86dcaf')).toBe(true);
  });

  it('drops empty values and lets the caller change the receive window', () => {
    const q = buildMexcSignedQuery('s', { symbol: 'BTCUSDT', price: '' }, 5, 10000);
    expect(q).toMatch(/^symbol=BTCUSDT&recvWindow=10000&timestamp=5&signature=[0-9a-f]{64}$/);
  });

  it('never puts the secret in the output', () => {
    expect(buildMexcSignedQuery('SUPER-SECRET-VALUE', { symbol: 'BTCUSDT' }, 1)).not.toContain('SUPER-SECRET-VALUE');
  });
});
