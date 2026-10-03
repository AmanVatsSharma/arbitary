export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Streaming SSE proxy -> NestJS. Passes the upstream event stream through
 * untouched. `request.signal` propagates client disconnects so the backend
 * SSE subscription is torn down immediately.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/stream/, '');
  const BACKEND = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';

  try {
    const res = await fetch(`${BACKEND}/api/stream${path}${url.search}`, {
      headers: { Accept: 'text/event-stream' },
      cache: 'no-store',
      signal: request.signal,
    });

    if (!res.ok || !res.body) {
      return new Response(
        JSON.stringify({ error: `Upstream returned ${res.status}` }),
        {
          status: res.status,
          headers: { 'content-type': 'application/json' },
        },
      );
    }

    return new Response(res.body, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        // Disable proxy buffering (nginx etc.) so events flush immediately.
        'x-accel-buffering': 'no',
      },
    });
  } catch {
    return new Response(
      JSON.stringify({
        error: 'Stream backend unavailable',
        hint: 'Start the NestJS server on port 3000',
      }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }
}
