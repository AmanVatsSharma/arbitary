/* ------------------------------------------------------------------ */
/* Core domain types                                                   */
/* ------------------------------------------------------------------ */

export type ExchangeType = 'binance' | 'okx' | 'kucoin' | 'mexc' | 'bitget';

export interface ExchangeAccountConfig {
  exchange: ExchangeType;
  apiKey: string;
  apiSecret: string;
  label: string;
}

export type ExchangeStatus = 'healthy' | 'degraded' | 'down';

export interface LatencyMetric {
  exchange: ExchangeType;
  timestamp: string;
  latencyMs: number;
  status: ExchangeStatus;
  error?: string;
}

/** Single point in a latency sparkline / history series. */
export interface LatencyHistoryPoint {
  t: number; // epoch ms
  ms: number; // -1 when probe failed
}

export interface LatencySummary {
  exchange: ExchangeType;
  currentLatencyMs: number;
  avgLatencyMs: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  jitterMs: number;
  uptimePct: number;
  samples: number;
  status: ExchangeStatus;
  lastChecked: string;
}

/* ------------------------------------------------------------------ */
/* Market data (Binance)                                               */
/* ------------------------------------------------------------------ */

export interface BinanceTicker {
  symbol: string;
  lastPrice: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  quoteVolume: number;
  bidPrice: number;
  askPrice: number;
  /** Epoch ms of the last stream update (server-side receive time). */
  receivedAt?: number;
  /** Exchange event time (Binance `E` field). */
  eventTime?: number;
}

export interface BinanceOrderBookLevel {
  price: number;
  quantity: number;
}

export interface BinanceOrderBook {
  symbol: string;
  bids: BinanceOrderBookLevel[];
  asks: BinanceOrderBookLevel[];
  lastUpdateId: number;
  receivedAt?: number;
}

export interface BinanceTrade {
  id: number;
  price: number;
  qty: number;
  quoteQty: number;
  time: number;
  isBuyerMaker: boolean;
}

/* ------------------------------------------------------------------ */
/* Public aliases (expected by consumers as @shared/models)           */
/* ------------------------------------------------------------------ */

export type Ticker = BinanceTicker;
export type OrderBook = BinanceOrderBook;
export type Trade = BinanceTrade;

export interface Candle {
  symbol: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
}

export type ArbitrageOpportunity = ArbOpportunity;

/* ------------------------------------------------------------------ */
/* Cross-exchange quotes & arbitrage                                   */
/* ------------------------------------------------------------------ */

/**
 * A single exchange's live two-sided price for the tracked symbol.
 * `rttMs` is the order-path latency estimate: REST round-trip for polled
 * exchanges, WS push delay (receive - event time) for streamed ones.
 */
export interface ExchangeQuote {
  exchange: ExchangeType;
  /** Native symbol on that exchange (BTCUSDT vs BTC-USDT). */
  symbol: string;
  bid: number;
  ask: number;
  last: number | null;
  rttMs: number | null;
  source: 'ws' | 'rest';
  receivedAt: number; // epoch ms
}

/** Buy on one exchange, sell on another, after taker fees both legs. */
export interface ArbOpportunity {
  buyExchange: ExchangeType;
  sellExchange: ExchangeType;
  buyPrice: number; // ask on the buy exchange
  sellPrice: number; // bid on the sell exchange
  grossDiff: number;
  grossPct: number;
  netDiff: number; // after taker fees on both legs
  netPct: number;
  worstLegAgeMs: number; // age of the staler quote leg at compute time
}

/** Best-net-% sample — powers the live opportunity chart. */
export interface NetPctSample {
  t: number; // epoch ms
  v: number; // best net % across all routes at time t
}

/** A logged net-positive detection (route crossed above fees). */
export interface OpportunityEvent {
  t: number;
  buyExchange: ExchangeType;
  sellExchange: ExchangeType;
  buyPrice: number;
  sellPrice: number;
  grossPct: number;
  netPct: number;
}

/** Session aggregates for one directed route. */
export interface RouteStat {
  buyExchange: ExchangeType;
  sellExchange: ExchangeType;
  samples: number;
  positiveSamples: number;
  maxNetPct: number;
  avgNetPct: number;
}

export interface QuotesPayload {
  serverTime: string;
  baseSymbol: string; // e.g. "BTC/USDT"
  quotes: ExchangeQuote[];
  opportunities: ArbOpportunity[];
  /** Rolling best-net-% series (session). */
  series: NetPctSample[];
  /** Most recent net-positive detections, newest last. */
  events: OpportunityEvent[];
  /** Per-route session aggregates. */
  routeStats: RouteStat[];
}

/* ------------------------------------------------------------------ */
/* Real-time stream (SSE) contract                                     */
/* ------------------------------------------------------------------ */

/** Health of the upstream Binance WebSocket feed on the backend. */
export type FeedStatus = 'connecting' | 'live' | 'reconnecting' | 'stale' | 'down';

export interface FeedInfo {
  status: FeedStatus;
  symbol: string;
  connectedAt: string | null;
  lastMessageAt: string | null;
  reconnectAttempts: number;
  usingRestFallback: boolean;
}

/** Full state snapshot sent to a client on SSE connect. */
export interface MarketSnapshot {
  serverTime: string;
  feed: FeedInfo;
  quotes: QuotesPayload;
  latency: {
    latest: LatencyMetric[];
    summary: LatencySummary[];
    history: Record<string, LatencyHistoryPoint[]>;
  };
}

/** Server heartbeat — lets clients detect a dead/hung connection. */
export interface HeartbeatPayload {
  serverTime: string;
  feed: FeedInfo;
}

/** Discriminated union of every SSE event the backend can emit. */
export interface StreamEventMap {
  snapshot: MarketSnapshot;
  quotes: QuotesPayload;
  latency: {
    latest: LatencyMetric[];
    summary: LatencySummary[];
    history: Record<string, LatencyHistoryPoint[]>;
  };
  heartbeat: HeartbeatPayload;
}

export type StreamEventName = keyof StreamEventMap;
