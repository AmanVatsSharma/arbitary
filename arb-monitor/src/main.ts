import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'warn', 'error'],
  });
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  app.enableCors({ origin: true });
  app.enableShutdownHooks();
  const port = process.env.PORT || 3000;
  await app.listen(port);
  Logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);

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
