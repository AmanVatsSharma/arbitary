import { createHmac } from 'node:crypto';
import type { VenueCredentials } from '../venue';

const hmacBase64 = (secret: string, plain: string): string => createHmac('sha256', secret).update(plain).digest('base64');

/** The passphrase is never sent as typed: KuCoin wants base64(HMAC-SHA256(secret, passphrase)) (key version 3). */
export const kucoinPassphrase = (secret: string, passphrase: string): string => hmacBase64(secret, passphrase);

/**
 * KuCoin request headers, as in KuCoin's own SDK (kucoin-universal-sdk): the signature is
 * base64(HMAC-SHA256(secret, timestamp + METHOD + path[?query] + body)), body being the exact JSON that is sent.
 */
export function kucoinHeaders(
  c: VenueCredentials,
  method: string,
  pathWithQuery: string,
  body: string,
  nowMs: number,
): Record<string, string> {
  const timestamp = String(nowMs);
  const headers: Record<string, string> = {
    'KC-API-KEY': c.apiKey,
    'KC-API-SIGN': hmacBase64(c.apiSecret, timestamp + method + pathWithQuery + body),
    'KC-API-TIMESTAMP': timestamp,
    'KC-API-PASSPHRASE': kucoinPassphrase(c.apiSecret, c.passphrase ?? ''),
    'KC-API-KEY-VERSION': '3',
  };
  if (body !== '') headers['Content-Type'] = 'application/json';
  return headers;
}
