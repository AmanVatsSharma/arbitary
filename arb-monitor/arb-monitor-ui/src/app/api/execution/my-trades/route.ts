export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BACKEND = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';

export async function GET(request: Request) {
    try {
        const limit = new URL(request.url).searchParams.get('limit') ?? '20';
        const res = await fetch(`${BACKEND}/api/execution/my-trades?limit=${encodeURIComponent(limit)}`, {
            headers: { Accept: 'application/json' },
            next: { revalidate: 0 },
        } as RequestInit);
        if (!res.ok) {
            return new Response(
                JSON.stringify({ error: `Upstream ${res.status}` }),
                { status: res.status, headers: { 'content-type': 'application/json' } },
            );
        }
        return Response.json(await res.json());
    } catch {
        return new Response(
            JSON.stringify({ error: 'Backend unavailable' }),
            { status: 503, headers: { 'content-type': 'application/json' } },
        );
    }
}
