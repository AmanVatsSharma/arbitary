import { bitgetHeaders } from './bitget-signing';

// Expected values computed independently with openssl (HMAC-SHA256, then base64) for the scheme Bitget documents:
// timestamp (ms, as text) + METHOD + requestPath + ("?" + query when there is one) + body.
const BODY = '{"symbol":"BTCUSDT","side":"buy","orderType":"limit","force":"gtc","price":"83000","size":"0.00006","clientOid":"ord1700000000000ab3de"}';
const creds = { apiKey: 'bgkey', apiSecret: 'BGSECRET', passphrase: 'bgpass' };

describe('bitgetHeaders', () => {
  it('signs timestamp + METHOD + path + body, with the timestamp in milliseconds as text', () => {
    const h = bitgetHeaders(creds, 'POST', '/api/v2/spot/trade/place-order', BODY, 1700000000000);
    expect(h).toEqual({
      'ACCESS-KEY': 'bgkey',
      'ACCESS-SIGN': 'jOWGm+Li2tvOwxxG1qTsXORvH5tLkA74b9BhnGlw3nc=',
      'ACCESS-TIMESTAMP': '1700000000000',
      'ACCESS-PASSPHRASE': 'bgpass',
      'Content-Type': 'application/json',
      locale: 'en-US',
    });
  });

  it('signs the path with its query string for a GET (and still sends the content type Bitget shows in every example)', () => {
    const h = bitgetHeaders(creds, 'GET', '/api/v2/spot/trade/orderInfo?orderId=123', '', 1700000000000);
    expect(h['ACCESS-SIGN']).toBe('21O0d/BOLKSz5KktdWBGOcW0h6mmqyslYq7p4DjDPxQ=');
    expect(h['Content-Type']).toBe('application/json');
  });

  it('sends the passphrase exactly as typed, and an empty one when there is none', () => {
    expect(bitgetHeaders({ ...creds, passphrase: ' spaced ' }, 'GET', '/x', '', 1)['ACCESS-PASSPHRASE']).toBe(' spaced ');
    expect(bitgetHeaders({ apiKey: 'k', apiSecret: 's' }, 'GET', '/x', '', 1)['ACCESS-PASSPHRASE']).toBe('');
  });

  it('never puts the secret in a header', () => {
    expect(JSON.stringify(bitgetHeaders(creds, 'GET', '/x', '', 1))).not.toContain('BGSECRET');
  });
});
