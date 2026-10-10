import { fmtMoney, fmtMoneyWhole } from './format';
import { fmtBps } from './instruments';

export interface TicketLimits {
  symbols: string[];
  maxOrderUsd: number;
  maxDailyUsd: number;
  allowAnySymbol: boolean;
  maxSpreadBps: number;
  minVolume24hUsd: number;
}

export interface TicketInput {
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  symbol: string;
  sizeText: string;
  priceText: string;
}

export interface TicketContext {
  limits: TicketLimits | null;
  /** Notional already accepted today, or null when unknown. */
  spentTodayUsd: number | null;
  /** Live best ask (buy) / bid (sell) of the chosen exchange for the chosen symbol, or null. */
  referencePrice: number | null;
  connected: boolean;
  /** The exchange's display name for messages; Binance when omitted. */
  exchangeLabel?: string;
  /** Whether the exchange lists the symbol: true or false once known, undefined while it is still loading. */
  listed?: boolean;
  /** Spread and 24h volume of the symbol; omitted for the symbol the live stream tracks, which has no such rule. */
  liquidity?: { spreadBps: number | null; volume24hUsd: number | null };
}

export interface TicketCheck {
  ok: boolean;
  size: number | null;
  price: number | null;
  notionalUsd: number | null;
  problems: string[];
  warnings: string[];
}

const positive = (text: string): number | null => {
  const n = Number(text);
  return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

const usd = fmtMoney;

/**
 * The size for a "25, 50, 75, 100 percent" button: that share of the balance that pays for it. A buy spends the
 * share of the quote balance at `price`; a sell offers the share of the coin balance. Always rounded DOWN to 8
 * decimals, so 100 percent can be afforded; null when there is nothing sensible to size from.
 */
export function quickSize(percent: number, side: 'buy' | 'sell', available: number | null | undefined, price: number | null): string | null {
  if (!(percent >= 1 && percent <= 100)) return null;
  if (typeof available !== 'number' || !Number.isFinite(available) || available <= 0) return null;
  let raw: number;
  if (side === 'buy') {
    if (price === null || !(price > 0)) return null;
    raw = ((available * percent) / 100) / price;
  } else {
    raw = (available * percent) / 100;
  }
  const floored = Math.floor(raw * 1e8 + 1e-6) / 1e8;
  if (!(floored > 0)) return null;
  return floored.toFixed(8).replace(/\.?0+$/, '');
}

/**
 * Thin-market advice for a MARKET order, in the same terms as the server's rule. Empty when nothing applies or
 * there is no liquidity data (the live-feed symbol has no such rule). Used by the single and the two-leg ticket.
 */
export function thinMarketProblems(symbol: string, limits: TicketLimits, liquidity: TicketContext['liquidity']): string[] {
  if (!liquidity) return [];
  const out: string[] = [];
  const advice = 'Use a limit order instead.';
  if (liquidity.spreadBps === null) {
    out.push(`The spread of ${symbol} is unknown, so a market order cannot be checked. ${advice}`);
  } else if (liquidity.spreadBps > limits.maxSpreadBps) {
    out.push(
      `The spread (${fmtBps(liquidity.spreadBps)}) is wider than your ${limits.maxSpreadBps} bps limit for market orders on ${symbol}. ${advice}`,
    );
  }
  if (limits.minVolume24hUsd > 0) {
    if (liquidity.volume24hUsd === null) {
      out.push(`The 24h volume of ${symbol} is unknown, so a market order cannot be checked. ${advice}`);
    } else if (liquidity.volume24hUsd < limits.minVolume24hUsd) {
      out.push(
        `${symbol} traded only ${fmtMoneyWhole(liquidity.volume24hUsd)} in the last 24 hours, under your ${fmtMoneyWhole(limits.minVolume24hUsd)} minimum for market orders. ${advice}`,
      );
    }
  }
  return out;
}

/**
 * Advisory pre-flight mirroring the backend guardrails so the user sees problems before
 * submitting. The backend remains the authority and re-checks everything.
 */
export function checkTicket(input: TicketInput, ctx: TicketContext): TicketCheck {
  const problems: string[] = [];
  const warnings: string[] = [];

  const label = ctx.exchangeLabel ?? 'Binance';
  if (!ctx.connected) problems.push(`Connect ${label} in Settings first.`);

  const size = positive(input.sizeText);
  if (size === null) problems.push('Enter a size greater than zero.');

  let price: number | null = null;
  if (input.type === 'limit') {
    price = positive(input.priceText);
    if (price === null) problems.push('Enter a limit price greater than zero.');
  } else {
    price = ctx.referencePrice;
  }

  const notionalUsd = size !== null && price !== null ? size * price : null;

  if (ctx.limits) {
    const onList = ctx.limits.symbols.includes(input.symbol);
    if (!onList && !ctx.limits.allowAnySymbol) {
      problems.push(`${input.symbol} is not in your allowed symbols (${ctx.limits.symbols.join(', ')}).`);
    } else if (!onList && ctx.listed === false) {
      problems.push(`${input.symbol} is not listed on ${label}.`);
    }
    if (notionalUsd !== null && notionalUsd > ctx.limits.maxOrderUsd) {
      problems.push(`Order value ${usd(notionalUsd)} exceeds your per-order limit of ${usd(ctx.limits.maxOrderUsd)}.`);
    }
    if (notionalUsd !== null && ctx.spentTodayUsd !== null && ctx.spentTodayUsd + notionalUsd > ctx.limits.maxDailyUsd) {
      problems.push(
        `This order would bring today's total to ${usd(ctx.spentTodayUsd + notionalUsd)}, over your daily limit of ${usd(ctx.limits.maxDailyUsd)}.`,
      );
    }
    if (ctx.spentTodayUsd === null) {
      warnings.push("Today's daily usage is unavailable; the server will still enforce your daily limit.");
    }
    if (input.type === 'market') problems.push(...thinMarketProblems(input.symbol, ctx.limits, ctx.liquidity));
  } else {
    warnings.push('Your order limits could not be loaded; the server will still enforce them.');
  }

  // The backend refuses a market order it cannot price (no fresh reference), and the user could not
  // be shown what they are approving, so this blocks review instead of just warning.
  if (notionalUsd === null && size !== null && input.type === 'market') {
    problems.push(`Waiting for a fresh live ${label} price to estimate this order.`);
  }

  return { ok: problems.length === 0, size, price, notionalUsd, problems, warnings };
}
