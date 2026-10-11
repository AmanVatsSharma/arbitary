import { proxyToBackend } from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ path: string[] }> };
const handle = async (req: Request, ctx: Ctx) => proxyToBackend(req, 'data', (await ctx.params).path);

/** The arbitrage data page: stats, old-history clean-up and CSV export. */
export const GET = handle;
export const POST = handle;
