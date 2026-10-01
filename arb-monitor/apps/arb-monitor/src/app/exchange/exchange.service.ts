import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import type { ExchangeType, ExchangeQuote, LatencySummary, LatencyHistoryPoint } from '@arb/shared-types';

export interface ExchangeConnection {
  exchange: ExchangeType;
  connected: boolean;
  lastPingMs: number;
}

@Injectable()
export class ExchangeService implements OnModuleInit, OnModuleDestroy {
  private connections = new Map<ExchangeType, ExchangeConnection>();
  private probes = new Map<ExchangeType, NodeJS.Timeout>();
  private readonly PROBE_INTERVAL_MS = 30_000;
  private readonly HISTORY_WINDOW_MS = 5 * 60_000;

  private readonly exchangeMeta: Record<ExchangeType, { symbol: string; apiUrl: string; wsUrl: string }> = {
    binance: { symbol: 'BTCUSDT', apiUrl: 'https://api.binance.com', wsUrl: 'wss://stream.binance.com:9443/ws' },
    okx:     { symbol: 'BTC-USDT', apiUrl: 'https://www.okx.com', wsUrl: 'wss://ws.okx.com:8443/ws/v5/public' },
    kucoin:  { symbol: 'BTC-USDT', apiUrl: 'https://api.kucoin.com', wsUrl: 'wss://ws-api.kucoin.com' },
    mexc:    { symbol: 'BTC_USDT', apiUrl: 'https://api.mexc.com', wsUrl: 'wss://wbs.mexc.com/ws' },
  };

  private latencyHistory = new Map<ExchangeType, LatencyHistoryPoint[]>();
  private currentSummaries = new Map<ExchangeType, LatencySummary>();

  onModuleInit() {
    const exchanges: ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc'];
    for (const ex of exchanges) {
      this.connections.set(ex, { exchange: ex, connected: false, lastPingMs: -1 });
      this.latencyHistory.set(ex, []);
      this.probes.set(ex, setInterval(() => this.probe(ex), this.PROBE_INTERVAL_MS));
      setTimeout(() => this.probe(ex), Math.random() * 5_000);
    }
  }

  onModuleDestroy() {
    for (const [ex, t] of this.probes) clearInterval(t);
  }

  async probe(ex: ExchangeType) {
    const start = Date.now();
    try {
      const url = `${this.exchangeMeta[ex].apiUrl}/api/v3/ping`;
      const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      const rtt = Date.now() - start;
      const status: 'healthy' | 'degraded' | 'down' = rtt < 500 ? 'healthy' : rtt < 1500 ? 'degraded' : 'down';
      this.connections.set(ex, { exchange: ex, connected: true, lastPingMs: rtt });
      const history = this.latencyHistory.get(ex)!;
      const cutoff = Date.now() - this.HISTORY_WINDOW_MS;
      history.push({ t: Date.now(), ms: rtt });
      while (history.length && history[0].t < cutoff) history.shift();
      this.currentSummaries.set(ex, this.buildSummary(ex, history, status));
    } catch {
      this.connections.set(ex, { exchange: ex, connected: false, lastPingMs: -1 });
      const history = this.latencyHistory.get(ex)!;
      history.push({ t: Date.now(), ms: -1 });
      this.currentSummaries.set(ex, this.buildSummary(ex, history, 'down'));
    }
  }

  getConnectionStatus(ex: ExchangeType): ExchangeConnection | undefined {
    return this.connections.get(ex);
  }

  getLatencySummary(ex: ExchangeType): LatencySummary | undefined {
    return this.currentSummaries.get(ex);
  }

  getAllSummaries(): LatencySummary[] {
    return Array.from(this.currentSummaries.values());
  }

  getLatencyHistory(ex: ExchangeType): LatencyHistoryPoint[] {
    return this.latencyHistory.get(ex) ?? [];
  }

  getExchangeMeta(ex: ExchangeType) {
    return this.exchangeMeta[ex];
  }

  private buildSummary(ex: ExchangeType, history: LatencyHistoryPoint[], status: 'healthy' | 'degraded' | 'down'): LatencySummary {
    const valid = history.filter((p) => p.ms >= 0).map((p) => p.ms);
    const samples = valid.length;
    if (samples === 0) {
      return {
        exchange: ex, currentLatencyMs: -1, avgLatencyMs: -1, minLatencyMs: -1,
        maxLatencyMs: -1, p50LatencyMs: -1, p95LatencyMs: -1, jitterMs: -1,
        uptimePct: 0, samples: 0, status, lastChecked: new Date().toISOString(),
      };
    }
    const sorted = [...valid].sort((a, b) => a - b);
    const avg = valid.reduce((a, b) => a + b, 0) / samples;
    const p50 = sorted[Math.floor(samples * 0.5)];
    const p95 = sorted[Math.min(Math.floor(samples * 0.95), samples - 1)];
    const jitter = p95 - p50;
    const failures = history.filter((p) => p.ms < 0).length;
    return {
      exchange: ex,
      currentLatencyMs: valid.at(-1)!,
      avgLatencyMs: round1(avg),
      minLatencyMs: sorted[0],
      maxLatencyMs: sorted.at(-1)!,
      p50LatencyMs: p50,
      p95LatencyMs: p95,
      jitterMs: jitter,
      uptimePct: round2((1 - failures / history.length) * 100),
      samples,
      status,
      lastChecked: new Date().toISOString(),
    };
  }

  async ticker(ex: ExchangeType, pair: string): Promise<{ last: number; bid: number; ask: number } | null> {
    try {
      const meta = this.exchangeMeta[ex];
      const symbol = meta.symbol;
      const start = Date.now();
      const res = await fetch(`${meta.apiUrl}/api/v3/ticker/bookTicker?symbol=${symbol}`);
      const rtt = Date.now() - start;
      const history = this.latencyHistory.get(ex)!;
      history.push({ t: Date.now(), ms: rtt });
      this.connections.set(ex, { exchange: ex, connected: true, lastPingMs: rtt });
      if (!res.ok) return null;
      const data = await res.json();
      return { bid: parseFloat(data.bestBid), ask: parseFloat(data.bestAsk), last: (parseFloat(data.bestBid) + parseFloat(data.bestAsk)) / 2 };
    } catch {
      return null;
    }
  }

  async orderBook(ex: ExchangeType, symbol: string): Promise<{ bids: [number, number][]; asks: [number, number][] } | null> {
    try {
      const meta = this.exchangeMeta[ex];
      const res = await fetch(`${meta.apiUrl}/api/v3/depth?symbol=${symbol}&limit=5`);
      if (!res.ok) return null;
      const data = await res.json();
      return { bids: data.bids as [number, number][], asks: data.asks as [number, number][] };
    } catch {
      return null;
    }
  }
}

function round1(n: number): number { return Math.round(n * 10) / 10; }
function round2(n: number): number { return Math.round(n * 100) / 100; }
