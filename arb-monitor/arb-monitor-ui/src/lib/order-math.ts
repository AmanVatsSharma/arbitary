import { fmtMoney } from './format';

export interface TicketLimits {
  symbols: string[];
  maxOrderUsd: number;
  maxDailyUsd: number;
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
  /** Live best ask (buy) / bid (sell) of the chosen exchange for the tracked symbol, or null. */
  referencePrice: number | null;
  trackedSymbol: string | null;
  connected: boolean;
  /** The exchange's display name for messages; Binance when omitted. */
  exchangeLabel?: string;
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
  } else if (input.symbol === ctx.trackedSymbol) {
    price = ctx.referencePrice;
  } else {
    problems.push(
      ctx.trackedSymbol
        ? `Market orders are only available for ${ctx.trackedSymbol}; use a limit order for ${input.symbol}.`
        : `There is no live price for ${input.symbol}; use a limit order.`,
    );
  }

  const notionalUsd = size !== null && price !== null ? size * price : null;

  if (ctx.limits) {
    if (!ctx.limits.symbols.includes(input.symbol)) {
      problems.push(`${input.symbol} is not in your allowed symbols (${ctx.limits.symbols.join(', ')}).`);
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
  } else {
    warnings.push('Your order limits could not be loaded; the server will still enforce them.');
  }

  // The backend refuses a market order it cannot price (no fresh reference), and the user could not
  // be shown what they are approving, so this blocks review instead of just warning.
  const symbolHasLivePrice = input.symbol === ctx.trackedSymbol;
  if (notionalUsd === null && size !== null && input.type === 'market' && symbolHasLivePrice) {
    problems.push(`Waiting for a fresh live ${label} price to estimate this order.`);
  }

  return { ok: problems.length === 0, size, price, notionalUsd, problems, warnings };
}
