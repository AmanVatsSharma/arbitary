import { createHmac } from 'node:crypto';
import type { VenueCredentials } from '../venue';

/**
 * Bitget v2 request headers: the timestamp is milliseconds since the epoch, as text, the passphrase goes as typed, and
 * the signature is base64(HMAC-SHA256(secret, timestamp + METHOD + path[?query] + body)), body being the exact JSON sent
 * (empty for a GET). Bitget's own examples send the content type and locale on every call, GETs included.
 */
export function bitgetHeaders(
  c: VenueCredentials,
  method: string,
  pathWithQuery: string,
  body: string,
  nowMs: number,
): Record<string, string> {
  const timestamp = String(nowMs);
  return {
    'ACCESS-KEY': c.apiKey,
    'ACCESS-SIGN': createHmac('sha256', c.apiSecret).update(timestamp + method + pathWithQuery + body).digest('base64'),
    'ACCESS-TIMESTAMP': timestamp,
    'ACCESS-PASSPHRASE': c.passphrase ?? '',
    'Content-Type': 'application/json',
    locale: 'en-US',
  };
}
