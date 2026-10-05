import { okxHeaders } from './okx-signing';

// Expected values computed independently with Python hmac/base64 for the scheme OKX documents and CCXT implements.
const BODY = '{"instId":"BTC-USDT","tdMode":"cash","side":"buy","ordType":"market","sz":"0.002","tgtCcy":"base_ccy","clOrdId":"ord1700000000000ab3de"}';
const creds = { apiKey: 'okkey', apiSecret: 'OKSECRET', passphrase: 'okpass' };

describe('okxHeaders', () => {
  it('uses an ISO-8601 millisecond UTC timestamp and signs timestamp + METHOD + path + body', () => {
    const h = okxHeaders(creds, 'POST', '/api/v5/trade/order', BODY, 1700000000000);
    expect(h).toEqual({
      'OK-ACCESS-KEY': 'okkey',
      'OK-ACCESS-SIGN': 'RjCeckLGdMywAgJkO21u3fSuzAutUCxfOhX3KFYyOBc=',
      'OK-ACCESS-TIMESTAMP': '2023-11-14T22:13:20.000Z',
      'OK-ACCESS-PASSPHRASE': 'okpass',
      'Content-Type': 'application/json',
    });
  });

  it('signs the path with its query string for a GET and sends no content type', () => {
    const h = okxHeaders(creds, 'GET', '/api/v5/trade/order?instId=BTC-USDT&ordId=123', '', 1700000000000);
    expect(h['OK-ACCESS-SIGN']).toBe('jlqOg18HDxj4Tpr7c4Vc2yxDyohO2W7cu3opUt+tFjI=');
    expect(h['Content-Type']).toBeUndefined();
  });

  it('never puts the secret in a header', () => {
    expect(JSON.stringify(okxHeaders(creds, 'GET', '/x', '', 1))).not.toContain('OKSECRET');
  });
});
