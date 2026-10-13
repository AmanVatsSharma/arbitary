/* ------------------------------------------------------------------ */
/* Trading execution, portfolio & risk types                           */
/* ------------------------------------------------------------------ */

import type { ArbOpportunity, ExchangeType } from './shared-types';

/* ------------------------------------------------------------------ */
/* Order                                                               */
/* ------------------------------------------------------------------ */

export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit';
export type OrderStatus =
  | 'pending'
  | 'submitted'
  | 'partially_filled'
  | 'filled'
  | 'cancelled'
  | 'failed';

export interface Order {
  id: string;
  exchange: ExchangeType;
  side: OrderSide;
  type: OrderType;
  /** Base-asset quantity (e.g. BTC). */
  size: number;
  /** Limit price — only used when type === 'limit'. */
  price?: number;
  status: OrderStatus;
  /** Original requested size; may exceed filled if partial. */
  requestedSize: number;
  /** Cumulative filled size. */
  filledSize: number;
  /** Average fill price across all fills. */
  avgFillPrice?: number;
  createdAt: string;
  updatedAt: string;
  /** Populated after execution — actual fill prices. */
  fills: Fill[];
  /** Human-readable reason for failures/cancellations. */
  reason?: string;
  /** Route this order was intended to execute on (buyExchange>sellExchange). */
  route?: string;
  /** Exact Binance spot symbol this order trades (e.g. BTCUSDT). */
  symbol?: string;
  /** The exchange's own id for the order (ours is `id`): what a cancel, a lookup and the exchange's own history use. */
  exchangeOrderId?: string;
}

export interface Fill {
  id: string;
  orderId: string;
  exchange: ExchangeType;
  side: OrderSide;
  price: number;
  size: number;
  fee: number;
  feeAsset: string;
  timestamp: string;
}

/* ------------------------------------------------------------------ */
/* Position                                                             */
/* ------------------------------------------------------------------ */

export interface Position {
  id: string;
  exchange: ExchangeType;
  side: 'long' | 'short';
  /** Base-asset quantity currently held. */
  size: number;
  /** Average entry price (cost basis). */
  entryPrice: number;
  /** Current mark-to-market price. */
  currentPrice: number;
  /** Unrealized P&L in quote currency. */
  unrealizedPnl: number;
  /** Unrealized P&L as percentage of position value. */
  unrealizedPnlPct: number;
  /** Realized P&L from partial closes. */
  realizedPnl: number;
  openedAt: string;
  updatedAt: string;
  /** Order IDs that contributed to this position. */
  orderIds: string[];
}

/* ------------------------------------------------------------------ */
/* Balance                                                              */
/* ------------------------------------------------------------------ */

export interface Balance {
  asset: string;
  free: number;
  locked: number;
  total: number;
  /** Value of `total` in USD from a real USDT market price; null when the asset has no such market. */
  valueUsd?: number | null;
}

export interface ExchangeBalance {
  exchange: ExchangeType;
  balances: Record<string, Balance>;
  /** Estimated total value in quote currency (baseAsset). */
  estimatedValue: number;
  updatedAt: string;
  /** Assets held but not valued because no USDT market price exists. Never guessed. */
  unvaluedAssets?: string[];
}

export interface PortfolioSummary {
  /** Net worth across all exchanges in quote currency. */
  totalValue: number;
  /** Unrealized P&L across all open positions. */
  totalUnrealizedPnl: number;
  /** Realized P&L across all closed trades this session. */
  totalRealizedPnl: number;
  /** Combined P&L. */
  totalPnl: number;
  /** Per-exchange breakdown. */
  byExchange: ExchangeBalance[];
  /** All-time high net worth this session. */
  peakValue: number;
  /** Drawdown from peak (negative number). */
  drawdownFromPeak: number;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Risk rules                                                           */
/* ------------------------------------------------------------------ */

export interface RiskLimits {
  /** Maximum base-asset size per single order. */
  maxOrderSize: number;
  /** Maximum open position size per exchange. */
  maxPositionSize: number;
  /** Stop trading if daily loss exceeds this % of starting balance. */
  maxDailyLossPct: number;
  /** Only execute if net arbitrage % exceeds this threshold. */
  minNetProfitPct: number;
  /** Maximum open positions across all exchanges. */
  maxOpenPositions: number;
  /** Maximum total exposure (sum of position values). */
  maxTotalExposure: number;
}

export const DEFAULT_RISK_LIMITS: RiskLimits = {
  maxOrderSize: 0.05,
  maxPositionSize: 0.1,
  maxDailyLossPct: 2.0,
  minNetProfitPct: 0.05,
  maxOpenPositions: 5,
  maxTotalExposure: 0.5,
};

export interface RiskCheckResult {
  passed: boolean;
  /** Which check failed — empty if passed. */
  violations: string[];
}

export interface PlaceOrderRequest {
  /** Optional; when present it must be `binance` (the only execution venue). */
  exchange?: ExchangeType;
  /** Exact Binance spot symbol, e.g. BTCUSDT. Required; validated against the allowlist. */
  symbol: string;
  side: OrderSide;
  size: number;
  price?: number;
  type?: OrderType;
  route?: string;
}

export interface ExecutionResult {
  order: Order;
  fill?: Fill;
}

export interface ExecutionStrategy {
  execute(order: Order): Promise<ExecutionResult>;
  cancel(orderId: string): Promise<Order | null>;
  getOrder(orderId: string): Promise<Order | null>;
  getOpenOrders(exchange?: ExchangeType): Promise<Order[]>;
}

/* ------------------------------------------------------------------ */
/* Public aliases (expected by consumers as @shared/models)           */
/* ------------------------------------------------------------------ */

export type Opportunity = ArbOpportunity;

/* ------------------------------------------------------------------ */
/* Trade report / session stats                                         */
/* ------------------------------------------------------------------ */

export interface TradeReport {
  /** Total number of filled orders. */
  totalTrades: number;
  /** Orders that made money (netPnl > 0). */
  winningTrades: number;
  /** Orders that lost money. */
  losingTrades: number;
  /** Win rate as percentage. */
  winRate: number;
  /** Total realized P&L. */
  totalPnl: number;
  /** Average win amount. */
  avgWin: number;
  /** Average loss amount (negative). */
  avgLoss: number;
  /** Profit factor = gross profit / gross loss. */
  profitFactor: number;
  /** Best single trade P&L. */
  bestTrade: number;
  /** Worst single trade P&L. */
  worstTrade: number;
  /** Per-route breakdown. */
  byRoute: RouteReport[];
  /** Per-exchange breakdown. */
  byExchange: ExchangeReport[];
  /** All trade P&L values for distribution chart. */
  tradePnlValues: number[];
}

export interface RouteReport {
  route: string;
  trades: number;
  wins: number;
  losses: number;
  totalPnl: number;
  avgNetPct: number;
  maxNetPct: number;
}

export interface ExchangeReport {
  exchange: ExchangeType;
  trades: number;
  totalPnl: number;
  avgSlippage: number;
}

export interface SessionStats {
  /** When the first order was recorded, or null if none yet. */
  startedAt: string | null;
  /** Orders that reached the exchange (definitive rejections excluded). */
  ordersPlaced: number;
  /** Orders recorded as filled. */
  ordersFilled: number;
  /** Orders recorded as cancelled. */
  ordersCancelled: number;
  /** Orders Binance definitively rejected. */
  ordersFailed: number;
  /** Realised P&L across recorded trades. */
  pnl: number;
  /** Realised P&L since the start of the current day window (see dailyWindowStart). */
  dailyPnl: number;
}
