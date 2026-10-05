import { proxyToBackend } from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ path: string[] }> };

/** Read-only market analytics: GET only, so no other method can reach the backend through here. */
export const GET = async (req: Request, ctx: Ctx) => proxyToBackend(req, 'analytics', (await ctx.params).path);
