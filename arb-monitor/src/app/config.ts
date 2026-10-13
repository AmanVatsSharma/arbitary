import { ExchangeType } from '@arb-monitor/shared-types';

/**
 * Central, typed configuration. Reads environment variables once at boot
 * with safe defaults so every service shares one source of truth.
 */
export interface AppConfig {
  port: number;
  /** How often exchange health endpoints are probed (ms). */
  latencyCheckIntervalMs: number;
  /** Probe timeout before an exchange is marked down (ms). */
  probeTimeoutMs: number;
  /** Latency under this => healthy (ms); above => degraded. Failures => down. */
  healthyThresholdMs: number;
  /** Ring-buffer size per exchange for latency history. */
  maxSamplesPerExchange: number;
  /** History points sent to clients per exchange. */
  historyPointsSent: number;
  /** Binance combined WebSocket stream base URL. */
  binanceWsUrl: string;
  /** Symbol streamed to the dashboard. */
  binanceSymbol: string;
  /** Order book depth level maintained in memory. */
  orderBookDepth: number;
  /** Trades kept in the rolling tape. */
  tradeTapeSize: number;
  /** No WS message for this long => feed marked stale (ms). */
  feedStaleAfterMs: number;
  /** SSE heartbeat interval (ms). */
  heartbeatIntervalMs: number;
  /** Max WS reconnect backoff cap (ms). */
  reconnectMaxDelayMs: number;
  /** After this many failed WS connects, start REST polling fallback. */
  restFallbackAfterAttempts: number;
  /** REST fallback polling interval (ms). */
  restFallbackIntervalMs: number;
  /** Cross-exchange quote polling interval (ms). */
  quotesPollIntervalMs: number;
  /** Per-request timeout for quote polling (ms). */
  quoteTimeoutMs: number;
  /** Quotes older than this are excluded from arbitrage math (ms). */
  quoteStaleAfterMs: number;
  /** Traded pair used for cross-exchange comparison. */
  baseAsset: string;
  quoteAsset: string;
  /** Taker fee per exchange in basis points (1bp = 0.01%). */
  takerFeeBps: Record<ExchangeType, number>;
  /** How often each exchange's bulk ticker (bid and ask of every symbol) is read (ms). */
  instrumentsPriceIntervalMs: number;
  /** How often 24h volumes are read where they need a separate, heavier call (ms). */
  instrumentsVolumeIntervalMs: number;
  /** How often the list of tradable symbols is read (ms). */
  instrumentsCatalogIntervalMs: number;
  /** The arbitrage scanner (read-only, public data): switch, how often it scans, and what it refuses to trust. */
  scannerEnabled: boolean;
  scannerIntervalMs: number;
  /** A price older than this (ms) is ignored. */
  scannerMaxAgeMs: number;
  /** A leg with less 24h volume (USDT) than this is flagged thin. */
  scannerMinVolumeUsd: number;
  /** A gross gap wider than this (bps) is flagged suspicious: usually the same ticker on two different assets. */
  scannerMaxGrossBps: number;
  /** A venue whose own bid-ask gap is wider than this (bps) is flagged. */
  scannerMaxSpreadBps: number;
  /** The most (USDT of buying) the depth sizing considers per opportunity: the per-order cap. */
  scannerMaxNotionalUsd: number;
  /** How many profitable opportunities get their order books read on each scan. */
  scannerDepthCandidates: number;
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Optional per-exchange taker fee override via FEE_BPS_<EXCHANGE>. */
function feeBps(exchange: string, fallback: number): number {
  const raw = process.env[`FEE_BPS_${exchange.toUpperCase()}`];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export const appConfig: AppConfig = {
  port: num('PORT', 3000),
  latencyCheckIntervalMs: num('LATENCY_CHECK_INTERVAL_MS', 10_000),
  probeTimeoutMs: num('PROBE_TIMEOUT_MS', 4_000),
  healthyThresholdMs: num('HEALTHY_THRESHOLD_MS', 250),
  maxSamplesPerExchange: num('MAX_SAMPLES_PER_EXCHANGE', 500),
  historyPointsSent: num('HISTORY_POINTS_SENT', 60),
  binanceWsUrl:
    process.env.BINANCE_WS_URL ?? 'wss://stream.binance.com:9443/stream',
  binanceSymbol: (process.env.BINANCE_SYMBOL ?? 'BTCUSDT').toUpperCase(),
  orderBookDepth: num('ORDER_BOOK_DEPTH', 20),
  tradeTapeSize: num('TRADE_TAPE_SIZE', 40),
  feedStaleAfterMs: num('FEED_STALE_AFTER_MS', 10_000),
  heartbeatIntervalMs: num('HEARTBEAT_INTERVAL_MS', 5_000),
  reconnectMaxDelayMs: num('RECONNECT_MAX_DELAY_MS', 30_000),
  restFallbackAfterAttempts: num('REST_FALLBACK_AFTER_ATTEMPTS', 3),
  restFallbackIntervalMs: num('REST_FALLBACK_INTERVAL_MS', 2_000),
  quotesPollIntervalMs: num('QUOTES_POLL_INTERVAL_MS', 2_000),
  quoteTimeoutMs: num('QUOTE_TIMEOUT_MS', 4_000),
  quoteStaleAfterMs: num('QUOTE_STALE_AFTER_MS', 6_000),
  baseAsset: (process.env.BASE_ASSET ?? 'BTC').toUpperCase(),
  quoteAsset: (process.env.QUOTE_ASSET ?? 'USDT').toUpperCase(),
  takerFeeBps: {
    binance: feeBps('binance', 10),
    okx: feeBps('okx', 10),
    kucoin: feeBps('kucoin', 10),
    mexc: feeBps('mexc', 5),
    // Bitget's standard spot fee is 0.1% (a few pairs list 0.2%); enter the real tier in the Arbitrage settings.
    bitget: feeBps('bitget', 10),
  },
  instrumentsPriceIntervalMs: num('INSTRUMENTS_PRICE_INTERVAL_MS', 3_000),
  instrumentsVolumeIntervalMs: num('INSTRUMENTS_VOLUME_INTERVAL_MS', 30_000),
  instrumentsCatalogIntervalMs: num('INSTRUMENTS_CATALOG_INTERVAL_MS', 30 * 60_000),
  scannerEnabled: (process.env.SCANNER_ENABLED ?? 'true').toLowerCase() !== 'false',
  scannerIntervalMs: num('SCANNER_INTERVAL_MS', 3_000),
  scannerMaxAgeMs: num('SCANNER_MAX_AGE_MS', 10_000),
  scannerMinVolumeUsd: num('SCANNER_MIN_VOLUME_USD', 250_000),
  scannerMaxGrossBps: num('SCANNER_MAX_GROSS_BPS', 300),
  scannerMaxSpreadBps: num('SCANNER_MAX_SPREAD_BPS', 50),
  scannerMaxNotionalUsd: num('SCANNER_MAX_NOTIONAL_USD', 250),
  scannerDepthCandidates: num('SCANNER_DEPTH_CANDIDATES', 8),
};

export interface ExchangeProbeTarget {
  exchange: ExchangeType;
  healthUrl: string;
  label: string;
}

export const EXCHANGE_PROBE_TARGETS: ExchangeProbeTarget[] = [
  { exchange: 'binance', healthUrl: 'https://api.binance.com/api/v3/ping', label: 'Binance' },
  { exchange: 'okx', healthUrl: 'https://www.okx.com/api/v5/public/time', label: 'OKX' },
  { exchange: 'kucoin', healthUrl: 'https://api.kucoin.com/api/v1/timestamp', label: 'KuCoin' },
  { exchange: 'mexc', healthUrl: 'https://api.mexc.com/api/v3/ping', label: 'MEXC' },
  { exchange: 'bitget', healthUrl: 'https://api.bitget.com/api/v2/public/time', label: 'Bitget' },
];
