export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/binance/, '');
  const query = url.searchParams.toString();
  const BACKEND = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';
  const fullPath = query ? `${path}?${query}` : path;

  try {
    const res = await fetch(`${BACKEND}/api/binance${fullPath}`, {
      headers: { Accept: 'application/json' },
      next: { revalidate: 0 },
    });

    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: `Binance upstream ${res.status}` }),
        { status: res.status, headers: { 'content-type': 'application/json' } }
      );
    }

    const data = await res.json();
    return Response.json(data);
  } catch {
    return new Response(
      JSON.stringify({ error: 'Binance backend unavailable', hint: 'Start NestJS on port 3000' }),
      { status: 503, headers: { 'content-type': 'application/json' } }
    );
  }
}