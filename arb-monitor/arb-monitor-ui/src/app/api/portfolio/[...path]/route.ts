import { proxyToBackend } from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ path: string[] }> };
const handle = async (req: Request, ctx: Ctx) => proxyToBackend(req, 'portfolio', (await ctx.params).path);

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
