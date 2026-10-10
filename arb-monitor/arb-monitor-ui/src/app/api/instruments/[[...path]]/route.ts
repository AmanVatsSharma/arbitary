import { proxyToBackend } from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Optional catch-all: the search itself is `/api/instruments` with no further path. */
type Ctx = { params: Promise<{ path?: string[] }> };

/** Public market data (symbol lists and prices): GET only, so no other method can reach the backend through here. */
export const GET = async (req: Request, ctx: Ctx) => proxyToBackend(req, 'instruments', (await ctx.params).path ?? []);
