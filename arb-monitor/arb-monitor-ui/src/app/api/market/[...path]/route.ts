import { proxyToBackend } from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ path: string[] }> };

/** Public market data for the chart (candles, order book, trades): GET only, so no other method can reach the backend through here. */
export const GET = async (req: Request, ctx: Ctx) => proxyToBackend(req, 'market', (await ctx.params).path);
