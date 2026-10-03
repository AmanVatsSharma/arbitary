type HeaderValue = string | string[] | undefined;

export interface RequestLike {
  headers: Record<string, HeaderValue>;
  ip?: string;
  socket?: { remoteAddress?: string };
}

const first = (v: HeaderValue): string | undefined => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/**
 * Real client address. nginx overwrites X-Real-IP with $remote_addr and the API/UI
 * only listen on loopback, so X-Real-IP is trustworthy here. X-Forwarded-For can be
 * forged at its left end; its LAST entry is the one our own proxy appended.
 */
export function clientIp(req: RequestLike): string | null {
  const real = first(req.headers['x-real-ip']);
  if (real) return real;
  const forwarded = first(req.headers['x-forwarded-for']);
  if (forwarded) {
    const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.ip ?? req.socket?.remoteAddress ?? null;
}
