import { createHmac } from 'node:crypto';

/** HMAC-SHA256 (hex) over the exact query string, as Binance expects. */
export function signQuery(secret: string, query: string): string {
  return createHmac('sha256', secret).update(query).digest('hex');
}

/**
 * Builds `<query>&signature=<hex>` with `recvWindow` (default 5000) and `timestamp`
 * injected so every signed call site is compliant. The timestamp cannot be overridden.
 */
export function buildSignedQuery(
  secret: string,
  params: Record<string, string>,
  now: number = Date.now(),
): string {
  const query = new URLSearchParams({
    recvWindow: '5000',
    ...params,
    timestamp: String(now),
  }).toString();
  return `${query}&signature=${signQuery(secret, query)}`;
}
