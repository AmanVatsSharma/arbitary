import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Subject } from 'rxjs';
import {
  BinanceOrderBook,
  BinanceTicker,
  BinanceTrade,
  FeedInfo,
  FeedStatus,
} from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { BinanceService } from '../binance/binance.service';

/** Raw shapes of the Binance combined-stream messages we subscribe to. */
interface RawTickerEvent {
  E: number;
  s: string;
  c: string; // last price
  P: string; // price change percent
  h: string; // 24h high
  l: string; // 24h low
  v: string; // base volume
  q: string; // quote volume
  b: string; // best bid
  a: string; // best ask
}

interface RawDepthEvent {
  lastUpdateId: number;
  bids: [string, string][];
  asks: [string, string][];
}

interface RawTradeEvent {
  t: number; // trade id
  p: string; // price
  q: string; // qty
  T: number; // trade time
  m: boolean; // is buyer maker
}

interface CombinedStreamMessage {
  stream: string;
  data: unknown;
}

/**
 * Maintains a single persistent Binance WebSocket connection (combined
 * stream: ticker + partial depth + trades), keeps ms-fresh snapshots in
 * memory and re-publishes every update on rxjs subjects for the SSE layer.
 *
 * Resilience: exponential backoff + jitter reconnects, a staleness watchdog
 * that force-cycles a silent connection, and a REST polling fallback that
 * keeps the dashboard usable while the socket is down.
 */
@Injectable()
export class MarketStreamService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MarketStreamService.name);
  private ws: WebSocket | null = null;
  private destroyed = false;
  private status: FeedStatus = 'connecting';
  private connectedAt: Date | null = null;
  private lastMessageAt: number | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private restTimer: ReturnType<typeof setInterval> | null = null;
  private usingRestFallback = false;

  private ticker: BinanceTicker | null = null;
  private orderBook: BinanceOrderBook | null = null;
  private tape: BinanceTrade[] = [];

  readonly ticker$ = new Subject<BinanceTicker>();
  readonly depth$ = new Subject<BinanceOrderBook>();
  readonly trades$ = new Subject<BinanceTrade>();
  /** Feed status transitions (for logging / health endpoint consumers). */
  readonly status$ = new Subject<FeedStatus>();

  constructor(private readonly binance: BinanceService) {}

  onModuleInit(): void {
    this.connect();
    this.startWatchdog();
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.stopRestFallback();
    this.ws?.close(1000, 'shutdown');
    this.ticker$.complete();
    this.depth$.complete();
    this.trades$.complete();
    this.status$.complete();
  }

  private get streamUrl(): string {
    const s = appConfig.binanceSymbol.toLowerCase();
    const d = appConfig.orderBookDepth;
    const streams = [`${s}@ticker`, `${s}@depth${d}@100ms`, `${s}@trade`];
    return `${appConfig.binanceWsUrl}?streams=${streams.join('/')}`;
  }

  private setStatus(next: FeedStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.status$.next(next);
    this.logger.log(`Feed status → ${next}`);
  }

  private connect(): void {
    if (this.destroyed) return;
    this.setStatus(this.reconnectAttempts === 0 ? 'connecting' : 'reconnecting');
    try {
      this.ws = new WebSocket(this.streamUrl);
    } catch (err) {
      this.logger.error(`WebSocket construction failed: ${String(err)}`);
      this.scheduleReconnect();
      return;
    }

    this.ws.addEventListener('open', () => {
      this.reconnectAttempts = 0;
      this.connectedAt = new Date();
      this.lastMessageAt = Date.now();
      this.stopRestFallback();
      this.setStatus('live');
    });

    this.ws.addEventListener('message', (ev: MessageEvent) => {
      this.lastMessageAt = Date.now();
      try {
        this.handleMessage(JSON.parse(String(ev.data)) as CombinedStreamMessage);
      } catch {
        this.logger.warn('Discarded malformed stream message');
      }
    });

    this.ws.addEventListener('close', () => {
      if (this.destroyed) return;
      this.connectedAt = null;
      this.scheduleReconnect();
    });

    this.ws.addEventListener('error', () => {
      // 'close' always follows 'error' — reconnection handled there.
      this.logger.warn('WebSocket error event received');
    });
  }

  private handleMessage(msg: CombinedStreamMessage): void {
    const sym = appConfig.binanceSymbol;
    if (msg.stream === `${sym.toLowerCase()}@ticker`) {
      const d = msg.data as RawTickerEvent;
      const receivedAt = Date.now();
      this.ticker = {
        symbol: d.s,
        lastPrice: parseFloat(d.c),
        priceChangePercent: parseFloat(d.P),
        highPrice: parseFloat(d.h),
        lowPrice: parseFloat(d.l),
        volume: parseFloat(d.v),
        quoteVolume: parseFloat(d.q),
        bidPrice: parseFloat(d.b),
        askPrice: parseFloat(d.a),
        receivedAt,
        eventTime: d.E,
      };
      this.ticker$.next(this.ticker);
    } else if (msg.stream.includes('@depth')) {
      const d = msg.data as RawDepthEvent;
      const receivedAt = Date.now();
      this.orderBook = {
        symbol: sym,
        lastUpdateId: d.lastUpdateId,
        bids: d.bids
          .slice(0, appConfig.orderBookDepth)
          .map(([p, q]) => ({ price: parseFloat(p), quantity: parseFloat(q) })),
        asks: d.asks
          .slice(0, appConfig.orderBookDepth)
          .map(([p, q]) => ({ price: parseFloat(p), quantity: parseFloat(q) })),
        receivedAt,
      };
      this.depth$.next(this.orderBook);
    } else if (msg.stream.endsWith('@trade')) {
      const d = msg.data as RawTradeEvent;
      const price = parseFloat(d.p);
      const qty = parseFloat(d.q);
      const trade: BinanceTrade = {
        id: d.t,
        price,
        qty,
        quoteQty: price * qty,
        time: d.T,
        isBuyerMaker: d.m,
      };
      this.tape = [trade, ...this.tape].slice(0, appConfig.tradeTapeSize);
      this.trades$.next(trade);
    }
  }

  /** Exponential backoff with full jitter, capped. */
  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    if (
      this.reconnectAttempts >= appConfig.restFallbackAfterAttempts &&
      !this.usingRestFallback
    ) {
      this.startRestFallback();
    }
    const base = Math.min(
      1_000 * 2 ** Math.min(this.reconnectAttempts, 10),
      appConfig.reconnectMaxDelayMs,
    );
    const delay = Math.round(base * (0.5 + Math.random() * 0.5));
    this.logger.warn(
      `WebSocket disconnected — reconnect #${this.reconnectAttempts} in ${delay}ms`,
    );
    this.setStatus('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  /** If the socket is silent for too long, force-cycle it. */
  private startWatchdog(): void {
    this.watchdogTimer = setInterval(() => {
      if (
        this.status === 'live' &&
        this.lastMessageAt !== null &&
        Date.now() - this.lastMessageAt > appConfig.feedStaleAfterMs
      ) {
        this.logger.warn(
          `No messages for ${appConfig.feedStaleAfterMs}ms — cycling connection`,
        );
        this.setStatus('stale');
        this.ws?.close();
      }
    }, 1_000);
    (this.watchdogTimer as { unref?: () => void }).unref?.();
  }

  /**
   * Degraded mode: poll REST endpoints so the dashboard stays populated
   * while the WebSocket reconnects in the background.
   */
  private startRestFallback(): void {
    if (this.usingRestFallback) return;
    this.usingRestFallback = true;
    this.logger.warn('Activating REST polling fallback');
    const poll = async () => {
      try {
        const receivedAt = Date.now();
        const [ticker, orderBook] = await Promise.all([
          this.binance.getTicker(appConfig.binanceSymbol),
          this.binance.getOrderBook(
            appConfig.binanceSymbol,
            appConfig.orderBookDepth,
          ),
        ]);
        this.ticker = { ...ticker, receivedAt };
        this.orderBook = { ...orderBook, receivedAt };
        this.ticker$.next(this.ticker);
        this.depth$.next(this.orderBook);
        if (this.status === 'down') this.setStatus('reconnecting');
      } catch {
        this.setStatus('down');
      }
    };
    void poll();
    this.restTimer = setInterval(poll, appConfig.restFallbackIntervalMs);
    (this.restTimer as { unref?: () => void }).unref?.();
  }

  private stopRestFallback(): void {
    if (this.restTimer) clearInterval(this.restTimer);
    this.restTimer = null;
    this.usingRestFallback = false;
  }

  getFeedInfo(): FeedInfo {
    return {
      status: this.status,
      symbol: appConfig.binanceSymbol,
      connectedAt: this.connectedAt?.toISOString() ?? null,
      lastMessageAt:
        this.lastMessageAt !== null
          ? new Date(this.lastMessageAt).toISOString()
          : null,
      reconnectAttempts: this.reconnectAttempts,
      usingRestFallback: this.usingRestFallback,
    };
  }

  getTickerSnapshot(): BinanceTicker | null {
    return this.ticker;
  }

  getOrderBookSnapshot(): BinanceOrderBook | null {
    return this.orderBook;
  }

  getTradeTape(): BinanceTrade[] {
    return this.tape.slice();
  }
}
