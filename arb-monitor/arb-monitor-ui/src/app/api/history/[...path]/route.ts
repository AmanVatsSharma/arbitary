import { proxyToBackend } from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ path: string[] }> };
const handle = async (req: Request, ctx: Ctx) => proxyToBackend(req, 'history', (await ctx.params).path);

/** The order history: reads, a CSV, and one POST that asks the exchanges about open orders. Nothing here places or deletes anything. */
export const GET = handle;
export const POST = handle;
