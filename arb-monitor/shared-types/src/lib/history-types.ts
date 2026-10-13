import type { ExchangeType } from './shared-types';
import type { OrderSide, OrderType } from './trading-types';

/*
 * Order history: what the ledger holds, by day (UTC, the same day the daily order limit counts), with the fills,
 * the fees in USD where they can be worked out, and the buy-and-sell pairs with their net result.
 * Everything is what was RECORDED: an order's status is the last one seen (`stale` says it may have moved since).
 */

/** The ledger's own states. `unknown` is an order the exchange never confirmed: it may or may not exist. */
export type LedgerStatus = 'pending' | 'submitted' | 'open' | 'partially_filled' | 'filled' | 'cancelled' | 'failed' | 'unknown';

/** The filter on status the page offers. `open` is anything still working, `unconfirmed` is `unknown`. */
export type HistoryStatusGroup = 'all' | 'filled' | 'open' | 'cancelled' | 'failed' | 'unconfirmed';

/** Where an order came from: typed on the Trade page, the Trade page's two-leg ticket, or the auto-trader. */
export type OrderSource = 'manual' | 'pair' | 'trader';

export interface HistoryFill {
  id: string;
  orderId: string;
  /** Epoch ms. */
  at: number;
  price: number;
  size: number;
  fee: number;
  feeAsset: string | null;
  /** The fee in USD when it can be worked out (paid in USDT, or in the coin traded, at the fill price); null otherwise. */
  feeUsd: number | null;
}

export interface HistoryOrder {
  id: string;
  /** Epoch ms the order was placed. */
  at: number;
  updatedAt: number;
  exchange: ExchangeType;
  symbol: string | null;
  side: OrderSide;
  type: OrderType;
  size: number;
  price: number | null;
  status: LedgerStatus;
  filledSize: number;
  avgFillPrice: number | null;
  /** What the order was worth when it was placed (the figure the daily limit counts). */
  notionalUsd: number | null;
  /** What actually traded: filled size times the average price. */
  filledUsd: number | null;
  /** Fees in USD over the fills; null when there are no fills or no fee could be converted. */
  feeUsd: number | null;
  reason: string | null;
  source: OrderSource;
  pairId: string | null;
  exchangeOrderId: string | null;
  fills: HistoryFill[];
  /** True while the order is open or unconfirmed: the status is the last one seen and may have changed on the exchange. */
  stale: boolean;
}

export interface HistoryOrdersPage {
  /** The UTC days asked for, as YYYY-MM-DD. */
  from: string;
  to: string;
  /** Orders matching the filters in the whole range (not only this page). */
  total: number;
  items: HistoryOrder[];
}

export interface HistoryDay {
  /** YYYY-MM-DD, UTC. */
  day: string;
  orders: number;
  filled: number;
  open: number;
  cancelled: number;
  failed: number;
  unconfirmed: number;
  /** USD actually bought and sold that day (filled size times average price). */
  buyUsd: number;
  sellUsd: number;
  feesUsd: number;
  /** False when some filled order had no fee that could be converted to USD, so feesUsd is a floor. */
  feesComplete: boolean;
  /** Buy-and-sell pairs placed that day, and what the completed ones made after fees. */
  pairs: number;
  pairsNetUsd: number;
}

export type PairStatus = 'complete' | 'exposed' | 'failed' | 'open';

export interface HistoryPair {
  id: string;
  at: number;
  symbol: string | null;
  buyExchange: ExchangeType | null;
  sellExchange: ExchangeType | null;
  /** Coin bought and coin sold (filled). */
  buyQty: number;
  sellQty: number;
  buyUsd: number;
  sellUsd: number;
  grossUsd: number;
  feesUsd: number;
  /** Gross minus fees. Only a `complete` pair is a result; an `exposed` one still holds coin on one side. */
  netUsd: number;
  /** Coin bought and not sold (positive) or sold and not bought (negative). Zero for a complete pair. */
  exposedQty: number;
  status: PairStatus;
  source: OrderSource;
  orderIds: string[];
}

export interface HistoryRefreshResult {
  /** Orders that were open or unconfirmed and had an exchange id to ask about. */
  checked: number;
  /** Orders whose status or fill changed. */
  updated: number;
  /** Open orders that could not be asked about (no exchange id recorded, exchange not connected, or no answer). */
  skipped: number;
}
