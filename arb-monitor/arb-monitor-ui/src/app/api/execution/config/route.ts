export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BACKEND = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';

async function proxy(path: string, init?: RequestInit) {
  const res = await fetch(`${BACKEND}/api/execution${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    next: { revalidate: 0 },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => 'Unknown error');
    return new Response(JSON.stringify({ error: text, status: res.status }), {
      status: res.status,
      headers: { 'content-type': 'application/json' },
    });
  }
  return res;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const res = await proxy('/config', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return res;
  } catch {
    return new Response(
      JSON.stringify({ error: 'Failed to reach backend' }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }
}

export async function GET() {
  try {
    const res = await proxy('/config');
    if (!res.ok) return res;
    const data = await res.json();
    return Response.json(data);
  } catch {
    return new Response(
      JSON.stringify({ error: 'Backend unavailable' }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }
}
