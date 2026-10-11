import { proxyToBackend } from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ path: string[] }> };
const handle = async (req: Request, ctx: Ctx) => proxyToBackend(req, 'trader', (await ctx.params).path);

/** The arbitrage trader: state, settings, mode, stop, trades. No DELETE: nothing here removes anything. */
export const GET = handle;
export const POST = handle;
export const PUT = handle;
