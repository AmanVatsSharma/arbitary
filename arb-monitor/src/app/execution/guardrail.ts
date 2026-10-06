import type { ExchangeType } from '@arb-monitor/shared-types';
import type { OrderLimits } from '../settings/limits';

export interface GuardInput {
  /** The exchange the order is for; the reference price comes from its own feed. Defaults to binance. */
  exchange?: ExchangeType;
  symbol: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  size: number;
  limitPrice?: number;
  /** Value already committed earlier in the same action (a two-leg order's first leg), counted toward the daily limit. */
  pendingUsd?: number;
}

export interface GuardContext {
  limits: OrderLimits;
  /** Fresh best ask (buy) / bid (sell) for the symbol, or null when unknown. */
  referencePrice: number | null;
  /** Notional already accepted today (see dailyWindowStart). */
  spentTodayUsd: number;
}

export interface GuardResult {
  allowed: boolean;
  violations: string[];
  notionalUsd: number | null;
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * Pure pre-trade check. These limits are a fat-finger guard (owner decision:
 * editable in Settings), not abuse protection.
 */
export function evaluateOrder(input: GuardInput, ctx: GuardContext): GuardResult {
  const violations: string[] = [];

  if (!ctx.limits.symbols.includes(input.symbol)) {
    violations.push(
      `Symbol ${input.symbol} is not in the allowed list (${ctx.limits.symbols.join(', ')})`,
    );
  }

  const sizeOk = Number.isFinite(input.size) && input.size > 0;
  if (!sizeOk) violations.push('Order size must be a positive number');

  const limitInvalid =
    input.type === 'limit' && !(Number.isFinite(input.limitPrice) && (input.limitPrice as number) > 0);
  if (limitInvalid) violations.push('Limit orders need a positive price');

  const price = input.type === 'limit' ? (limitInvalid ? null : (input.limitPrice as number)) : ctx.referencePrice;

  let notionalUsd: number | null = null;
  if (price === null || !Number.isFinite(price) || price <= 0) {
    if (!limitInvalid) {
      violations.push(`No fresh reference price for ${input.symbol}; refusing to estimate the order value`);
    }
  } else if (sizeOk) {
    notionalUsd = input.size * price;
    if (notionalUsd > ctx.limits.maxOrderUsd) {
      violations.push(
        `Order value ${usd(notionalUsd)} exceeds the per-order limit of ${usd(ctx.limits.maxOrderUsd)}`,
      );
    }
    if (ctx.spentTodayUsd + notionalUsd > ctx.limits.maxDailyUsd) {
      violations.push(
        `This order would bring today's total to ${usd(ctx.spentTodayUsd + notionalUsd)}, over the daily limit of ${usd(ctx.limits.maxDailyUsd)}`,
      );
    }
  }

  return { allowed: violations.length === 0, violations, notionalUsd };
}
