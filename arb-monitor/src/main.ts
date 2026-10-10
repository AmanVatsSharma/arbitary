import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';
import { preferIpv4 } from './app/common/network';

// Before anything opens a connection: see network.ts for why.
preferIpv4();

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'warn', 'error'],
  });
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  app.enableCors({ origin: true });
  app.enableShutdownHooks();
  const port = process.env.PORT || 3000;
  // HOST is optional: unset keeps Nest's default bind; set HOST=127.0.0.1 to keep the
  // (unauthenticated) API off the public interface.
  const host = process.env.HOST?.trim();
  await (host ? app.listen(port, host) : app.listen(port));
  Logger.log(`🚀 Application is running on: http://${host || 'localhost'}:${port}/${globalPrefix}`);

  try {
    const sseModule = await import('./sse-server');
    const startSseServer = (sseModule as Record<string, unknown>).startServer as (port: number) => Promise<void>;
    const ssePort = Number(process.env.SSE_PORT || 3001);
    await startSseServer(ssePort);
    Logger.log(`📡 SSE quotes stream running on http://localhost:${ssePort}/api/stream/market`);
  } catch (err) {
    Logger.warn('SSE server not started; falling back to REST polling.');
    Logger.warn((err as Error)?.message || String(err));
  }
}

bootstrap();
