export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BACKEND = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const action = url.searchParams.get('action') ?? 'config';

  try {
    if (action === 'evaluate') {
      const body = await request.json().catch(() => ({}));
      const res = await fetch(`${BACKEND}/auto-trade/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        next: { revalidate: 0 },
      });
      if (!res.ok) throw new Error(`Upstream ${res.status}`);
      return Response.json(await res.json());
    }

    const res = await fetch(`${BACKEND}/auto-trade/config`, {
      headers: { Accept: 'application/json' },
      next: { revalidate: 0 },
    });
    if (!res.ok) throw new Error(`Upstream ${res.status}`);
    return Response.json(await res.json());
  } catch {
    // Return safe defaults when backend is unavailable
    if (action === 'evaluate') {
      return Response.json({ shouldTrade: false, reason: 'backend_unavailable' });
    }
    return Response.json({
      enabled: false,
      minSpreadBps: 0.05,
      maxPositionSize: 0.05,
      minNetProfitPct: 0.05,
      maxOpenPositions: 5,
    });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const res = await fetch(`${BACKEND}/auto-trade/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      next: { revalidate: 0 },
    });
    if (!res.ok) throw new Error(`Upstream ${res.status}`);
    return Response.json(await res.json());
  } catch {
    return new Response(
      JSON.stringify({ error: 'Backend unavailable' }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }
}
