import { createHmac } from 'node:crypto';

/**
 * MEXC spot v3 request signing, as in MEXC's own demo client (mexcdevelop/mexc-api-demo): the query string is
 * the parameters (values percent-encoded, "(" and ")" written %28 and %29) followed by recvWindow and timestamp;
 * the signature is HMAC-SHA256 of exactly that string as lowercase hex, appended as "&signature=". The same query
 * string is used for POST and DELETE; the secret never leaves this function.
 */
export function buildMexcSignedQuery(
  secret: string,
  params: Record<string, string>,
  nowMs: number,
  recvWindowMs = 5000,
): string {
  const entries = Object.entries({ ...params, recvWindow: String(recvWindowMs), timestamp: String(nowMs) }).filter(
    ([, v]) => v !== '' && v !== undefined,
  );
  const query = entries
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
  const signature = createHmac('sha256', secret).update(query).digest('hex');
  return `${query}&signature=${signature}`;
}
