import http from 'http';
import { EventEmitter } from 'events';
import { URL } from 'url';
import { QuotesPayload } from '@arb-monitor/shared-types';

type InternalMsg =
  | { type: 'snapshot'; data: QuotesPayload }
  | { type: 'quotes'; data: QuotesPayload };

const emitter = new EventEmitter();
let latestPayload: QuotesPayload | null = null;

export function publishQuotes(payload: QuotesPayload) {
  latestPayload = payload;
  emitter.emit('data', { type: 'quotes', data: payload } as InternalMsg);
}

export function publishSnapshot(payload: QuotesPayload) {
  latestPayload = payload;
  emitter.emit('data', { type: 'snapshot', data: payload } as InternalMsg);
}

const CLIENTS = new Set<http.ServerResponse>();
const asAny = (value: unknown): any => value as any;

function streamResponse(res: http.ServerResponse) {
  asAny(res).writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'X-Accel-Buffering': 'no',
  });

  if (latestPayload) {
    res.write(`event: snapshot\n`);
    res.write(`data: ${JSON.stringify(latestPayload)}\n\n`);
  }

  CLIENTS.add(res);

  const onData = (msg: InternalMsg) => {
    try {
      const eventName = msg.type === 'snapshot' ? 'snapshot' : 'quotes';
      res.write(`event: ${eventName}\n`);
      res.write(`data: ${JSON.stringify(msg.data)}\n\n`);
    } catch {
      // ignore serialization errors
    }
  };

  emitter.on('data', onData);

  res.on('close', () => {
    emitter.off('data', onData);
    CLIENTS.delete(res);
  });
}

export function startServer(port = 3001) {
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url || '/', `http://localhost:${port}`);
    const pathname = parsed.pathname;

    if (pathname === '/api/stream/market' && req.method === 'GET') {
      streamResponse(res);
      return;
    }

    if (pathname === '/api/stream/status' && req.method === 'GET') {
      asAny(res).writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(
        JSON.stringify({
          feed: { status: 'live', usingRESTFallback: false },
          quotes: latestPayload || null,
        }),
      );
      return;
    }

    asAny(res).writeHead(404);
    res.end('Not Found');
  });

  return new Promise<void>((resolve) => {
    server.listen(port, process.env.HOST?.trim() || '0.0.0.0', () => {
      console.log(`[sse-server] quotes stream running at http://localhost:${port}/api/stream/market`);
      resolve();
    });
    server.on('error', (err) => {
      console.error('[sse-server] failed to start:', err);
      resolve();
    });
  });
}

if (require.main === module) {
  startServer(process.env.SSE_PORT ? Number(process.env.SSE_PORT) : 3001).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
