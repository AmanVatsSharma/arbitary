import type { ExchangeType } from '@arb-monitor/shared-types';
import { VENUE_LABEL } from '../microstructure/tick';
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

/** How easily a symbol can be traded right now. A part is null when it is unknown. */
export interface Liquidity {
  spreadBps: number | null;
  volume24hUsd: number | null;
}

export interface GuardContext {
  limits: OrderLimits;
  /** Fresh best ask (buy) / bid (sell) for the symbol, or null when unknown. */
  referencePrice: number | null;
  /** Notional already accepted today (see dailyWindowStart). */
  spentTodayUsd: number;
  /**
   * Whether the exchange's symbol list contains the symbol. Only consulted for a symbol that is not on the
   * always-allowed list while `allowAnySymbol` is on; `undefined` means the list is not available (fail closed).
   */
  listed?: boolean;
  /**
   * Spread and 24h volume, given only when the reference price came from the bulk snapshot. Omitted for the live
   * feed's own symbol, so that path behaves exactly as it always has.
   */
  liquidity?: Liquidity;
}

export interface GuardResult {
  allowed: boolean;
  violations: string[];
  notionalUsd: number | null;
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const usd0 = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** Symbol rules: the always-allowed list, or any symbol the exchange lists when the owner allows that. */
function symbolViolation(input: GuardInput, ctx: GuardContext): string | null {
  if (ctx.limits.symbols.includes(input.symbol)) return null;
  if (!ctx.limits.allowAnySymbol) {
    return `Symbol ${input.symbol} is not in the allowed list (${ctx.limits.symbols.join(', ')})`;
  }
  if (ctx.listed === true) return null;
  if (ctx.listed === false) {
    return `${input.symbol} is not listed on ${VENUE_LABEL[input.exchange ?? 'binance']}`;
  }
  return `The list of tradable symbols is not available right now, so ${input.symbol} cannot be checked`;
}

/** A market order in a wide or thin market can fill far from the quote; a limit order names its own price. */
function liquidityViolations(input: GuardInput, ctx: GuardContext): string[] {
  const { liquidity, limits } = ctx;
  if (input.type !== 'market' || !liquidity) return [];
  const out: string[] = [];
  if (liquidity.spreadBps === null) {
    out.push(`The spread of ${input.symbol} is unknown, so a market order is refused (use a limit order)`);
  } else if (liquidity.spreadBps > limits.maxSpreadBps) {
    out.push(
      `The spread ${liquidity.spreadBps.toFixed(1)} bps is over the ${limits.maxSpreadBps} bps limit for market orders on ${input.symbol} (use a limit order)`,
    );
  }
  if (limits.minVolume24hUsd > 0) {
    if (liquidity.volume24hUsd === null) {
      out.push(`The 24h volume of ${input.symbol} is unknown, so a market order is refused (use a limit order)`);
    } else if (liquidity.volume24hUsd < limits.minVolume24hUsd) {
      out.push(
        `${input.symbol} 24h volume ${usd0(liquidity.volume24hUsd)} is under the ${usd0(limits.minVolume24hUsd)} minimum for market orders (use a limit order)`,
      );
    }
  }
  return out;
}

/**
 * Pure pre-trade check. These limits are a fat-finger guard (owner decision:
 * editable in Settings), not abuse protection.
 */
export function evaluateOrder(input: GuardInput, ctx: GuardContext): GuardResult {
  const violations: string[] = [];

  const symbolProblem = symbolViolation(input, ctx);
  if (symbolProblem) violations.push(symbolProblem);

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

  violations.push(...liquidityViolations(input, ctx));

  return { allowed: violations.length === 0, violations, notionalUsd };
}
