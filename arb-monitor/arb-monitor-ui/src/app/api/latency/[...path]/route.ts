export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** REST proxy -> NestJS /api/latency/* (prefix + query string preserved). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/latency/, '');

  const BACKEND = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';

  try {
    const res = await fetch(
      `${BACKEND}/api/latency${path}${url.search}`,
      {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      },
    );

    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: `Upstream returned ${res.status}` }),
        { status: res.status, headers: { 'content-type': 'application/json' } },
      );
    }

    const data = await res.json();
    return Response.json(data);
  } catch {
    return new Response(
      JSON.stringify({
        error: 'Latency backend unavailable',
        hint: 'Start the NestJS server on port 3000',
      }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }
}
