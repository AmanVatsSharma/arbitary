import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Subject } from 'rxjs';
import {
  ExchangeStatus,
  ExchangeType,
  LatencyHistoryPoint,
  LatencyMetric,
  LatencySummary,
} from '@arb-monitor/shared-types';
import { appConfig, EXCHANGE_PROBE_TARGETS, ExchangeProbeTarget } from '../config';

/** Fixed-capacity ring buffer — O(1) writes, no GC churn from array shifting. */
class RingBuffer {
  private readonly buf: LatencyHistoryPoint[] = [];
  constructor(private readonly capacity: number) {}

  push(point: LatencyHistoryPoint): void {
    if (this.buf.length >= this.capacity) {
      this.buf.shift();
    }
    this.buf.push(point);
  }

  toArray(): LatencyHistoryPoint[] {
    return this.buf.slice();
  }

  get length(): number {
    return this.buf.length;
  }
}

export interface LatencyPayload {
  latest: LatencyMetric[];
  summary: LatencySummary[];
  history: Record<string, LatencyHistoryPoint[]>;
}

/** A responded probe is at worst 'degraded'; only failures are 'down'. */
function classify(latencyMs: number): ExchangeStatus {
  return latencyMs < appConfig.healthyThresholdMs ? 'healthy' : 'degraded';
}

/** Nearest-rank percentile over a sorted ascending list. */
function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return -1;
  const rank = Math.ceil((p / 100) * sortedAsc.length);
  const idx = Math.min(Math.max(rank - 1, 0), sortedAsc.length - 1);
  return Math.round(sortedAsc[idx]);
}

@Injectable()
export class LatencyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LatencyService.name);
  private readonly history = new Map<ExchangeType, RingBuffer>();
  private readonly lastMetric = new Map<ExchangeType, LatencyMetric>();
  private timer: ReturnType<typeof setInterval> | null = null;

  /** Emits once per completed check cycle (all exchanges probed in parallel). */
  readonly updates$ = new Subject<void>();

  onModuleInit(): void {
    // Fire one probe immediately so the dashboard has data without waiting
    // a full interval, then keep probing on the configured cadence.
    void this.runCheck();
    this.timer = setInterval(
      () => void this.runCheck(),
      appConfig.latencyCheckIntervalMs,
    );
    // Never keep the process alive just for the probe timer.
    (this.timer as { unref?: () => void }).unref?.();
    this.logger.log(
      `Latency probing every ${appConfig.latencyCheckIntervalMs}ms across ${EXCHANGE_PROBE_TARGETS.length} exchanges`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Probe every exchange concurrently (wall-clock ~= slowest single probe). */
  async runCheck(): Promise<LatencyMetric[]> {
    const metrics = await Promise.all(
      EXCHANGE_PROBE_TARGETS.map((target) => this.measure(target)),
    );
    for (const metric of metrics) {
      let ring = this.history.get(metric.exchange);
      if (!ring) {
        ring = new RingBuffer(appConfig.maxSamplesPerExchange);
        this.history.set(metric.exchange, ring);
      }
      ring.push({ t: Date.parse(metric.timestamp), ms: metric.latencyMs });
      this.lastMetric.set(metric.exchange, metric);
    }
    this.updates$.next();
    return metrics;
  }

  async measure(target: ExchangeProbeTarget): Promise<LatencyMetric> {
    const start = performance.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        appConfig.probeTimeoutMs,
      );
      try {
        const res = await fetch(target.healthUrl, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        } as RequestInit);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } finally {
        clearTimeout(timeout);
      }
      const latencyMs = Math.max(0, Math.round(performance.now() - start));
      return {
        exchange: target.exchange,
        timestamp: new Date().toISOString(),
        latencyMs,
        status: classify(latencyMs),
      };
    } catch (err) {
      const reason =
        err instanceof Error && err.name === 'AbortError'
          ? 'timeout'
          : 'connection_failed';
      this.logger.warn(
        `Probe failed for ${target.label}: ${reason}`,
      );
      return {
        exchange: target.exchange,
        timestamp: new Date().toISOString(),
        latencyMs: -1,
        status: 'down',
        error: reason,
      };
    }
  }

  getLatest(): LatencyMetric[] {
    return EXCHANGE_PROBE_TARGETS.map(
      (t) =>
        this.lastMetric.get(t.exchange) ?? {
          exchange: t.exchange,
          timestamp: new Date().toISOString(),
          latencyMs: -1,
          status: 'down' as ExchangeStatus,
          error: 'not_probed_yet',
        },
    );
  }

  getSummary(): LatencySummary[] {
    return EXCHANGE_PROBE_TARGETS.map((target) => {
      const points = this.history.get(target.exchange)?.toArray() ?? [];
      const ok = points.filter((p) => p.ms >= 0).map((p) => p.ms);
      const sorted = [...ok].sort((a, b) => a - b);
      const last = this.lastMetric.get(target.exchange);
      const avg = ok.length
        ? Math.round(ok.reduce((a, b) => a + b, 0) / ok.length)
        : -1;
      const jitter =
        ok.length > 1
          ? Math.round(
              Math.sqrt(
                ok.reduce(
                  (acc, ms) => acc + (ms - avg) * (ms - avg),
                  0,
                ) / (ok.length - 1),
              ),
            )
          : ok.length === 1
            ? 0
            : -1;
      return {
        exchange: target.exchange,
        currentLatencyMs: last?.latencyMs ?? -1,
        avgLatencyMs: avg,
        minLatencyMs: sorted.length ? sorted[0] : -1,
        maxLatencyMs: sorted.length ? sorted[sorted.length - 1] : -1,
        p50LatencyMs: percentile(sorted, 50),
        p95LatencyMs: percentile(sorted, 95),
        jitterMs: jitter,
        uptimePct: points.length
          ? Math.round((ok.length / points.length) * 1000) / 10
          : 0,
        samples: points.length,
        status: last?.status ?? 'down',
        lastChecked: last?.timestamp ?? new Date().toISOString(),
      };
    });
  }

  getHistory(): Record<string, LatencyHistoryPoint[]> {
    const out: Record<string, LatencyHistoryPoint[]> = {};
    for (const target of EXCHANGE_PROBE_TARGETS) {
      const points = this.history.get(target.exchange)?.toArray() ?? [];
      out[target.exchange] = points.slice(-appConfig.historyPointsSent);
    }
    return out;
  }

  /** Everything the stream/REST layers need in one call. */
  getPayload(): LatencyPayload {
    return {
      latest: this.getLatest(),
      summary: this.getSummary(),
      history: this.getHistory(),
    };
  }
}
