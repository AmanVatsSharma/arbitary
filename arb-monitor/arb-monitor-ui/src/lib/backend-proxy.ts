const ALLOWED = new Set(['settings', 'execution', 'trades', 'portfolio', 'analytics', 'instruments', 'market', 'scanner', 'trader', 'data', 'history']);

export function isAllowedPrefix(prefix: string): boolean {
  return ALLOWED.has(prefix);
}

/**
 * Next hands us decoded path segments, so `%2e%2e` arrives as `..`. fetch() would then normalise
 * `/api/trades/../risk` to `/api/risk` and slip past the allow-list, which only checks the first
 * segment. Reject any segment that could change the path.
 */
export function isSafeSegment(segment: string): boolean {
  return segment !== '' && segment !== '.' && segment !== '..' && !/[\\/]/.test(segment);
}

/**
 * Only these request headers cross to the backend. `x-real-ip` is set by nginx and is what
 * lets the backend's audit log record the real client instead of the loopback proxy.
 */
export function buildForwardHeaders(incoming: Headers): Record<string, string> {
  const out: Record<string, string> = { accept: incoming.get('accept') ?? 'application/json' };
  const contentType = incoming.get('content-type');
  if (contentType) out['content-type'] = contentType;
  const realIp = incoming.get('x-real-ip');
  if (realIp) out['x-real-ip'] = realIp;
  return out;
}

export function buildTargetUrl(base: string, segments: string[], search: string): string {
  return `${base.replace(/\/+$/, '')}/api/${segments.map(encodeURIComponent).join('/')}${search}`;
}

/**
 * Server-side only. Forwards method, body and the allow-listed headers, and passes the status
 * and JSON error bodies (code / message / violations) through untouched.
 */
export async function proxyToBackend(req: Request, prefix: string, rest: string[]): Promise<Response> {
  const segments = [prefix, ...rest];
  if (!isAllowedPrefix(segments[0]) || !rest.every(isSafeSegment)) {
    return Response.json({ code: 'not_found', message: 'Unknown route' }, { status: 404 });
  }
  const base = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';
  const url = new URL(req.url);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  try {
    const res = await fetch(buildTargetUrl(base, segments, url.search), {
      method: req.method,
      headers: buildForwardHeaders(req.headers),
      body: hasBody ? await req.text() : undefined,
      cache: 'no-store',
      signal: req.signal,
    });
    return new Response(res.body, {
      status: res.status,
      headers: {
        'content-type': res.headers.get('content-type') ?? 'application/json',
        'cache-control': 'no-store',
      },
    });
  } catch {
    return Response.json(
      { code: 'backend_unavailable', message: 'The trading service is not reachable right now.' },
      { status: 502 },
    );
  }
}
