import { Controller, Get } from '@nestjs/common';
import { MarketStreamService } from '../market/market-stream.service';
import { LatencyService } from '../latency-checker/latency.service';

const BOOT_TIME = Date.now();

/**
 * Ops/k8s health endpoint: process vitals + feed + exchange statuses in
 * one payload. Cheap to poll, never touches upstream exchanges.
 */
@Controller('health')
export class HealthController {
  constructor(
    private readonly market: MarketStreamService,
    private readonly latency: LatencyService,
  ) {}

  @Get()
  check() {
    const mem = process.memoryUsage();
    const latest = this.latency.getLatest();
    const feed = this.market.getFeedInfo();
    const degraded = latest.some((m) => m.status !== 'healthy');
    return {
      status: feed.status === 'live' && !degraded ? 'ok' : 'degraded',
      uptimeSec: Math.round((Date.now() - BOOT_TIME) / 1000),
      feed,
      exchanges: latest.map((m) => ({
        exchange: m.exchange,
        status: m.status,
        latencyMs: m.latencyMs,
      })),
      memory: {
        rssMb: Math.round(mem.rss / 1024 / 1024),
        heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotalMb: Math.round(mem.heapTotal / 1024 / 1024),
      },
    };
  }
}
