import { kucoinHeaders, kucoinPassphrase } from './kucoin-signing';

// Expected values computed independently with Python hmac/base64 and OpenSSL for the algorithm in KuCoin's own SDK.
const BODY = '{"clientOid":"ord_1_ab3de","side":"buy","symbol":"BTC-USDT","type":"limit","price":"60000.5","size":"0.001"}';

describe('kucoinPassphrase', () => {
  it('is base64(HMAC-SHA256(secret, passphrase))', () => {
    expect(kucoinPassphrase('ksecret', 'mypass')).toBe('wVBFzv2Rtl3wwuywR2TuFXy+cRMkLx6PHpaO63DEOhg=');
  });
});

describe('kucoinHeaders', () => {
  const creds = { apiKey: 'key123', apiSecret: 'ksecret', passphrase: 'mypass' };

  it('signs timestamp + METHOD + path + body for a POST', () => {
    const h = kucoinHeaders(creds, 'POST', '/api/v1/hf/orders', BODY, 1700000000000);
    expect(h).toEqual({
      'KC-API-KEY': 'key123',
      'KC-API-SIGN': 'GxrULTxls03LiICMR2jdhnZwJJqp/dxywsh/Wb81Q6U=',
      'KC-API-TIMESTAMP': '1700000000000',
      'KC-API-PASSPHRASE': 'wVBFzv2Rtl3wwuywR2TuFXy+cRMkLx6PHpaO63DEOhg=',
      'KC-API-KEY-VERSION': '3',
      'Content-Type': 'application/json',
    });
  });

  it('signs the path including its query string for a GET, with no body', () => {
    const h = kucoinHeaders(creds, 'GET', '/api/v1/hf/orders/123?symbol=BTC-USDT', '', 1700000000000);
    expect(h['KC-API-SIGN']).toBe('ZSz5Y22E/Ez1FkYJweMzVbJIZtEc6RQv0DOEcL4aJJY=');
    expect(h['Content-Type']).toBeUndefined();
  });

  it('never puts the secret or the plain passphrase in a header', () => {
    const h = JSON.stringify(kucoinHeaders(creds, 'GET', '/x', '', 1));
    expect(h).not.toContain('ksecret');
    expect(h).not.toContain('"mypass"');
  });
});
