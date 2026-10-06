import type { ExchangeType } from './shared-types';

/*
 * Contract for the two-leg ticket: buy on one exchange and sell on another in one action.
 * Both legs are real market orders. What happens if only one fills is the owner's choice per ticket.
 */

/** What to do when exactly one leg fills. */
export type PairPolicy = 'show' | 'auto_close' | 'sequential';

export interface PairRequest {
  symbol: string;
  /** Base-asset quantity, the same on both legs. */
  size: number;
  buyExchange: ExchangeType;
  sellExchange: ExchangeType;
  /** Default `show`: record the exposure and offer the closing order, trade nothing further on its own. */
  ifOneLegFails?: PairPolicy;
  /** For `sequential`: which leg goes first (default `buy`). */
  firstLeg?: 'buy' | 'sell';
  /** Required to go ahead when the expected result after fees is negative. */
  acceptNegativeEdge?: boolean;
}

export type PairLegState = 'filled' | 'partial' | 'open' | 'failed' | 'unconfirmed' | 'not_sent';

export interface PairLeg {
  exchange: ExchangeType;
  side: 'buy' | 'sell';
  state: PairLegState;
  filledSize: number;
  avgFillPrice?: number;
  /** Our order id (the order is in the normal order history). */
  orderId?: string;
  error?: { code: string; message: string };
}

export type PairOutcome = 'filled_both' | 'exposed' | 'none';

/** The order that would flatten what is left over, or why none is offered. */
export interface PairExposure {
  /** True when a leg's result is unconfirmed or still open: check the exchange first; no closing order is offered. */
  uncertain: boolean;
  /** Plain-language description of the position left over. */
  description: string;
  /** The closing order, when the leftover is known. */
  close?: { exchange: ExchangeType; side: 'buy' | 'sell'; size: number };
}

export interface PairResult {
  outcome: PairOutcome;
  policy: PairPolicy;
  symbol: string;
  legs: { buy: PairLeg; sell: PairLeg };
  /** Expected result after both taker fees at the quotes used before sending, in basis points; null if unknown. */
  expectedNetBps: number | null;
  exposure?: PairExposure;
  /** Under `auto_close`: whether the reverse order was sent and what came of it. */
  autoClose?: { sent: boolean; error?: { code: string; message: string } };
}
