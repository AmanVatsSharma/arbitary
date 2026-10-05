import type { ExchangeType, FeedStatus } from '@arb-monitor/shared-types';
import { nowMs, ParsedQuote, Tick } from './tick';

/** The slice of the WebSocket API we use; lets tests inject a fake. */
export interface WebSocketLike {
  readyState: number;
  binaryType?: string;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (ev: any) => void): void;
}

export interface FeedPrepared {
  url: string;
  /** Messages to send as soon as the socket opens. */
  subscribe: string[];
  /** Keepalive frame and how often to send it. */
  ping?: string;
  pingEveryMs?: number;
}

export interface FeedSpec {
  venue: ExchangeType;
  /** Human description of the channel, shown on the page. */
  channel: string;
  binary?: boolean;
  /** The coarsest cadence this feed can ever have (e.g. an aggregated 100 ms feed). */
  cadenceFloorMs?: number;
  /**
   * What the exchange's timestamp in a frame means. 'quote' (default): when the quote was made, so
   * receive time minus it is a feed latency. 'trade': the time of the last trade, which says nothing
   * about quote latency and must not be reported as such.
   */
  exchangeTsMeans?: 'quote' | 'trade';
  /** Resolve the URL (some venues need a token first). May throw. */
  prepare(): Promise<FeedPrepared>;
  /** Extract a best bid/ask from one frame, or null for anything that is not a quote. */
  parse(data: string | Uint8Array): ParsedQuote | null;
}

export interface FeedConnectionOptions {
  spec: FeedSpec;
  onTick: (tick: Tick) => void;
  createSocket?: (url: string) => WebSocketLike;
  now?: () => number;
  /** 0..1, used for backoff jitter. */
  random?: () => number;
  staleAfterMs?: number;
  maxBackoffMs?: number;
  onStatus?: (state: FeedStatus) => void;
  onError?: (message: string) => void;
}

const OPEN = 1;

/**
 * One public market-data WebSocket, kept alive unattended: reconnects with exponential backoff and
 * jitter, cycles a connection that goes silent, sends the venue's keepalive, and counts traffic.
 * Public data only: nothing here ever sends an order or a credential.
 */
export class FeedConnection {
  state: FeedStatus = 'down';
  reconnects = 0;
  lastMessageAt: number | null = null;
  connectedAt: number | null = null;

  private ws: WebSocketLike | null = null;
  private stopped = true;
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  /** Message counts per whole second, for a rolling rate. */
  private readonly buckets = new Map<number, number>();

  private readonly now: () => number;
  private readonly random: () => number;
  private readonly staleAfterMs: number;
  private readonly maxBackoffMs: number;
  private readonly createSocket: (url: string) => WebSocketLike;

  constructor(private readonly o: FeedConnectionOptions) {
    this.now = o.now ?? nowMs;
    this.random = o.random ?? Math.random;
    this.staleAfterMs = o.staleAfterMs ?? 10_000;
    this.maxBackoffMs = o.maxBackoffMs ?? 30_000;
    this.createSocket = o.createSocket ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
  }

  get venue(): ExchangeType {
    return this.o.spec.venue;
  }

  get spec(): FeedSpec {
    return this.o.spec;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempts = 0;
    this.watchdog = setInterval(() => this.checkStale(), 1_000);
    (this.watchdog as { unref?: () => void }).unref?.();
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.reconnectTimer = null;
    this.watchdog = null;
    this.clearPing();
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.setState('down');
  }

  /** Messages per second over the last 10 s (or since the connection opened, if shorter). */
  messagesPerSec(): number {
    const now = this.now();
    const from = Math.max(this.connectedAt ?? now, now - 10_000);
    const span = Math.max(1, (now - from) / 1000);
    let total = 0;
    for (const [sec, n] of this.buckets) if (sec * 1000 >= from - 999 && sec * 1000 <= now) total += n;
    return total / span;
  }

  private setState(next: FeedStatus): void {
    if (this.state === next) return;
    this.state = next;
    this.o.onStatus?.(next);
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.setState(this.attempts === 0 ? 'connecting' : 'reconnecting');
    let prepared: FeedPrepared;
    try {
      prepared = await this.o.spec.prepare();
    } catch (err) {
      this.o.onError?.(`prepare failed: ${String((err as Error)?.message ?? err)}`);
      this.scheduleReconnect();
      return;
    }
    if (this.stopped) return;

    let ws: WebSocketLike;
    try {
      ws = this.createSocket(prepared.url);
    } catch (err) {
      this.o.onError?.(`socket construction failed: ${String((err as Error)?.message ?? err)}`);
      this.scheduleReconnect();
      return;
    }
    if (this.o.spec.binary) ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.attempts = 0;
      this.connectedAt = this.now();
      this.lastMessageAt = this.connectedAt;
      this.setState('live');
      for (const m of prepared.subscribe) ws.send(m);
      if (prepared.ping && prepared.pingEveryMs) {
        const ping = prepared.ping;
        this.pingTimer = setInterval(() => {
          if (ws.readyState === OPEN) ws.send(ping);
        }, prepared.pingEveryMs);
        (this.pingTimer as { unref?: () => void }).unref?.();
      }
    });

    ws.addEventListener('message', (ev: { data: unknown }) => {
      if (this.ws !== ws) return;
      const t = this.now(); // stamp as early as possible
      this.lastMessageAt = t;
      const sec = Math.floor(t / 1000);
      this.buckets.set(sec, (this.buckets.get(sec) ?? 0) + 1);
      if (this.buckets.size > 20) {
        for (const k of this.buckets.keys()) if (k < sec - 15) this.buckets.delete(k);
      }
      const frame = toFrame(ev.data);
      if (frame === null) return;
      const q = this.o.spec.parse(frame);
      if (!q) return;
      this.o.onTick({ venue: this.o.spec.venue, t, bid: q.bid, ask: q.ask, ...(q.exchangeTs !== undefined ? { exchangeTs: q.exchangeTs } : {}) });
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.connectedAt = null;
      this.clearPing();
      if (!this.stopped) this.scheduleReconnect();
    });

    // 'error' is always followed by 'close', which handles recovery.
    ws.addEventListener('error', () => undefined);
  }

  private clearPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.attempts += 1;
    this.reconnects += 1;
    const base = Math.min(1_000 * 2 ** Math.min(this.attempts, 10), this.maxBackoffMs);
    const delay = Math.round(base * (0.5 + this.random() * 0.5));
    this.setState('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private checkStale(): void {
    if (this.state !== 'live' || this.lastMessageAt === null) return;
    if (this.now() - this.lastMessageAt > this.staleAfterMs) {
      this.o.onError?.(`no messages for ${this.staleAfterMs} ms: cycling the connection`);
      this.setState('stale');
      this.ws?.close();
    }
  }
}

function toFrame(data: unknown): string | Uint8Array | null {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}
