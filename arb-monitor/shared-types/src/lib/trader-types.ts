import type { ExchangeType } from './shared-types';

/*
 * The arbitrage auto-trader and the settings the scanner and the trader share.
 * `dry_run` makes exactly the decisions `live` would, on fresh order books, and sends nothing: it records what it
 * would have made. `live` sends real orders through the guarded two-leg path.
 */

export type TraderMode = 'off' | 'dry_run' | 'live';

/** What the scanner assumes and what it refuses to trust. Editable on the page. */
export interface ScannerSettings {
  /** Taker fee per exchange in basis points (1 bp = 0.01%). Standard accounts: 10, MEXC 5. */
  feeBps: Record<ExchangeType, number>;
  /** A leg with less 24h volume (USDT) than this is flagged thin. */
  minVolumeUsd: number;
  /** A gross gap wider than this (bps) is flagged suspicious. */
  maxGrossBps: number;
  /** A venue whose own bid-ask gap is wider than this (bps) is flagged. */
  maxSpreadBps: number;
}

export interface TraderSettings {
  /** The gap after fees, at the size that would be traded, must be at least this (bps). */
  minNetBps: number;
  /** The expected profit in USDT at that size must be at least this. */
  minProfitUsd: number;
  /** The most (USDT of buying) one trade may use. */
  maxNotionalUsd: number;
  maxTradesPerHour: number;
  /** Realised loss in one UTC day at which the trader stops itself. */
  maxDailyLossUsd: number;
  /** Seconds to wait before trading the same pair on the same route again. */
  cooldownSec: number;
  /** Only these exchanges are used (at least two). */
  allowedExchanges: ExchangeType[];
  /** When not empty, only these symbols are traded. */
  allowSymbols: string[];
  /** These symbols are never traded. */
  blockSymbols: string[];
}

export interface ArbitrageSettings {
  scanner: ScannerSettings;
  trader: TraderSettings;
  /** Remembered between restarts only for `off` and `dry_run`: live is never resumed on its own. */
  mode: TraderMode;
}

export type SkipReason =
  | 'exchange_not_allowed'
  | 'symbol_blocked'
  | 'symbol_not_allowed'
  | 'cooldown'
  | 'rate_limit'
  | 'daily_loss'
  | 'books_unavailable'
  | 'below_min_net'
  | 'below_min_profit'
  | 'not_enabled'
  | 'not_fundable'
  | 'order_limit'
  | 'gap_already_traded';

export type TradeStatus = 'simulated' | 'filled_both' | 'exposed_dust' | 'exposed' | 'none' | 'error';

/** One decision to trade: simulated in `dry_run`, real in `live`. */
export interface TraderTrade {
  id: string;
  mode: Exclude<TraderMode, 'off'>;
  at: number;
  symbol: string;
  buyExchange: ExchangeType;
  sellExchange: ExchangeType;
  qty: number;
  notionalUsd: number;
  expectedNetBps: number;
  expectedProfitUsd: number;
  /** Live: from the fills and the taker fees. Dry run: what the two market orders would have made on the books read after the order delay (can be a loss). Null when unknown. */
  realizedProfitUsd: number | null;
  status: TradeStatus;
  /** Live: from the decision to the answer, in ms. Dry run: the order delay that was simulated. */
  latencyMs: number | null;
  buyOrderId: string | null;
  sellOrderId: string | null;
  /** Plain-language note: why it failed, what was left over. */
  note: string | null;
}

export interface TraderCounters {
  considered: number;
  traded: number;
  skipped: Partial<Record<SkipReason, number>>;
}

export interface TraderReadiness {
  exchange: ExchangeType;
  enabled: boolean;
  connected: boolean;
  /** Free USDT on the exchange, when it could be read. */
  usdtFree: number | null;
}

export interface TraderState {
  mode: TraderMode;
  /** The server owner can switch the trader off for good with AUTOTRADE_ENABLED=false. */
  allowed: boolean;
  armedSince: number | null;
  haltedReason: string | null;
  haltedAt: number | null;
  settings: ArbitrageSettings;
  counters: TraderCounters;
  tradesLastHour: number;
  readiness: TraderReadiness[];
  lastDecision: { at: number; symbol: string; action: 'trade' | 'skip'; reason: string } | null;
}

export interface TraderSummaryRow {
  mode: 'dry_run' | 'live';
  trades: number;
  wins: number;
  profitUsd: number;
  feesAssumedUsd: number | null;
  avgLatencyMs: number | null;
}

export interface TraderSummary {
  windowHours: number;
  rows: TraderSummaryRow[];
  bySymbol: Array<{ symbol: string; mode: 'dry_run' | 'live'; trades: number; profitUsd: number }>;
}

export interface DataTableStats {
  table: string;
  label: string;
  rows: number;
  oldestAt: number | null;
  newestAt: number | null;
  bytes: number | null;
}

export interface DataStats {
  tables: DataTableStats[];
}
