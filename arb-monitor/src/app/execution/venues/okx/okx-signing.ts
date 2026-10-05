import { createHmac } from 'node:crypto';
import type { VenueCredentials } from '../venue';

/**
 * OKX v5 request headers: the timestamp is ISO-8601 with milliseconds in UTC, the passphrase goes as typed, and the
 * signature is base64(HMAC-SHA256(secret, timestamp + METHOD + path[?query] + body)), body being the exact JSON sent.
 */
export function okxHeaders(
  c: VenueCredentials,
  method: string,
  pathWithQuery: string,
  body: string,
  nowMs: number,
): Record<string, string> {
  const timestamp = new Date(nowMs).toISOString();
  const headers: Record<string, string> = {
    'OK-ACCESS-KEY': c.apiKey,
    'OK-ACCESS-SIGN': createHmac('sha256', c.apiSecret).update(timestamp + method + pathWithQuery + body).digest('base64'),
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': c.passphrase ?? '',
  };
  if (body !== '') headers['Content-Type'] = 'application/json';
  return headers;
}
