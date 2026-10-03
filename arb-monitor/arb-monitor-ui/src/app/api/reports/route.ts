export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BACKEND = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const action = url.searchParams.get('action') ?? 'summary';

  try {
    const endpoint = action === 'summary'
      ? '/reports/summary'
      : action === 'trades'
        ? '/reports/trades'
        : action === 'stats'
          ? '/reports/stats'
          : action === 'spreads'
            ? '/reports/spreads'
            : action === 'export'
              ? '/reports/export'
              : '/reports/summary';

    const res = await fetch(`${BACKEND}${endpoint}`, {
      headers: { Accept: 'application/json' },
      next: { revalidate: 0 },
    });

    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: `Upstream ${res.status}` }),
        { status: res.status, headers: { 'content-type': 'application/json' } },
      );
    }
    return Response.json(await res.json());
  } catch {
    return Response.json({ empty: true, message: 'Backend unavailable' });
  }
}
