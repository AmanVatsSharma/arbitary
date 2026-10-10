import type { ExchangeQuote, ExchangeType, PairLeg, PairOutcome, PairPolicy } from '@arb-monitor/shared-types';
import type { ExchangeStatus } from '../hooks/useExchangeStatus';
import { exchangeLabel } from './exchange-meta';
import { DEFAULT_FEE_BPS } from './follow-form';
import { referencePrice } from './reference-price';

/** Exchanges that can take an order right now, in the usual order. */
export function tradableExchanges(statuses: ExchangeStatus[] | null): ExchangeType[] {
  return (statuses ?? []).filter((s) => s.connected && s.ordersEnabled).map((s) => s.exchange);
}

/** The first two different tradable exchanges, or null when a pair is not possible. */
export function defaultPair(tradable: ExchangeType[]): { buy: ExchangeType; sell: ExchangeType } | null {
  return tradable.length >= 2 ? { buy: tradable[0], sell: tradable[1] } : null;
}

export interface PairPreview {
  ready: boolean;
  buyAsk: number | null;
  sellBid: number | null;
  grossBps: number | null;
  netBps: number | null;
  buyValueUsd: number | null;
  sellValueUsd: number | null;
  grossUsd: number | null;
  feesUsd: number | null;
  netUsd: number | null;
}

const EMPTY: Omit<PairPreview, 'buyAsk' | 'sellBid'> = {
  ready: false, grossBps: null, netBps: null, buyValueUsd: null, sellValueUsd: null, grossUsd: null, feesUsd: null, netUsd: null,
};

/**
 * The expected result of buying at the buy exchange's ask and selling at the sell exchange's bid, after both default
 * taker fees. Advisory only (the server prices it again); null, never a guess, without a fresh price on both.
 */
export function pairPreview(
  quotes: readonly ExchangeQuote[],
  buy: ExchangeType,
  sell: ExchangeType,
  size: number,
  now: number = Date.now(),
): PairPreview {
  return pairPreviewFromPrices(
    referencePrice(quotes, buy, 'buy', now)?.price ?? null,
    referencePrice(quotes, sell, 'sell', now)?.price ?? null,
    buy,
    sell,
    size,
  );
}

/** The same preview from prices obtained any other way (the per-symbol snapshot); null prices mean "not ready". */
export function pairPreviewFromPrices(
  buyAsk: number | null,
  sellBid: number | null,
  buy: ExchangeType,
  sell: ExchangeType,
  size: number,
): PairPreview {
  if (buyAsk === null || sellBid === null || !(Number.isFinite(size) && size > 0)) return { ...EMPTY, buyAsk, sellBid };
  const feeBuy = DEFAULT_FEE_BPS[buy];
  const feeSell = DEFAULT_FEE_BPS[sell];
  const grossBps = ((sellBid - buyAsk) / buyAsk) * 1e4;
  const buyValueUsd = size * buyAsk;
  const sellValueUsd = size * sellBid;
  const grossUsd = sellValueUsd - buyValueUsd;
  const feesUsd = (buyValueUsd * feeBuy + sellValueUsd * feeSell) / 1e4;
  return {
    ready: true, buyAsk, sellBid, grossBps, netBps: grossBps - feeBuy - feeSell, buyValueUsd, sellValueUsd, grossUsd, feesUsd, netUsd: grossUsd - feesUsd,
  };
}

export interface PairProblemInput {
  tradableCount: number;
  buy: ExchangeType;
  sell: ExchangeType;
  symbol: string;
  allowedSymbols: string[];
  /** Any symbol an exchange lists may be traded, not just the allowed list. */
  allowAnySymbol?: boolean;
  /** Whether each exchange lists the symbol: true or false once known, undefined while loading. */
  listed?: { buy: boolean | undefined; sell: boolean | undefined };
  size: number;
  preview: PairPreview;
  /** The per-order limit in USD, or null while limits have not loaded. */
  maxOrderUsd: number | null;
  /** Free USDT on the buy exchange and free base asset on the sell exchange; null when not known. */
  usdtOnBuy: number | null;
  baseOnSell: number | null;
}

/** Why the two-leg order cannot be reviewed yet. Advisory: the server checks everything again. */
export function pairProblems(i: PairProblemInput): string[] {
  const out: string[] = [];
  const base = i.symbol.replace(/USDT$/, '');
  if (i.tradableCount < 2) out.push('Two exchanges that are connected and have orders switched on are needed for a two-leg order.');
  if (i.buy === i.sell) out.push('Choose two different exchanges.');
  if (!i.allowedSymbols.includes(i.symbol)) {
    if (!i.allowAnySymbol) out.push(`${i.symbol || 'This symbol'} is not in the allowed list. Add it in Settings.`);
    else {
      if (i.listed?.buy === false) out.push(`${i.symbol} is not listed on ${exchangeLabel(i.buy)}.`);
      if (i.listed?.sell === false) out.push(`${i.symbol} is not listed on ${exchangeLabel(i.sell)}.`);
    }
  }
  if (!(Number.isFinite(i.size) && i.size > 0)) out.push('Enter a size above zero.');
  if (!i.preview.ready && Number.isFinite(i.size) && i.size > 0) out.push('Waiting for a fresh live price on both exchanges.');
  if (i.maxOrderUsd !== null) {
    const worst = Math.max(i.preview.buyValueUsd ?? 0, i.preview.sellValueUsd ?? 0);
    if (worst > i.maxOrderUsd) out.push(`Each order is over the per-order limit of $${i.maxOrderUsd.toFixed(2)}. Use a smaller size.`);
  }
  if (i.usdtOnBuy !== null && i.preview.buyValueUsd !== null && i.usdtOnBuy < i.preview.buyValueUsd) {
    out.push(`Not enough USDT on ${i.buy}: ${i.usdtOnBuy.toFixed(2)} available.`);
  }
  if (i.baseOnSell !== null && Number.isFinite(i.size) && i.size > 0 && i.baseOnSell < i.size) {
    out.push(`Not enough ${base} on ${i.sell}: ${i.baseOnSell} available.`);
  }
  return out;
}

export interface PairForm {
  buy: ExchangeType;
  sell: ExchangeType;
  symbol: string;
  size: number;
  policy: PairPolicy;
  firstLeg: 'buy' | 'sell';
  acceptNegativeEdge: boolean;
}

/** The request body. The first leg is sent only for the sequential policy, the loss confirmation only when given. */
export function pairBody(f: PairForm): Record<string, unknown> {
  return {
    symbol: f.symbol,
    size: f.size,
    buyExchange: f.buy,
    sellExchange: f.sell,
    ifOneLegFails: f.policy,
    ...(f.policy === 'sequential' ? { firstLeg: f.firstLeg } : {}),
    ...(f.acceptNegativeEdge ? { acceptNegativeEdge: true } : {}),
  };
}

export const POLICY_OPTIONS: Array<{ value: PairPolicy; label: string; description: string }> = [
  {
    value: 'show',
    label: 'Show me, you decide',
    description: 'Send both at once. If only one goes through, show what is left over and offer the closing order. Nothing else is traded on its own.',
  },
  {
    value: 'auto_close',
    label: 'Close it automatically',
    description: 'Send both at once. If only one goes through, immediately send a market order to reverse it. This can lock in a loss at a bad price, and acts without asking.',
  },
  {
    value: 'sequential',
    label: 'One at a time',
    description: 'Send the leg you choose first, and the second only after it has filled. Slower, so the price can move in between.',
  },
];

export function outcomeHeadline(outcome: PairOutcome): string {
  return { filled_both: 'Both orders filled', none: 'Nothing was bought or sold', exposed: 'Only part of it went through' }[outcome];
}

const trim = (n: number) => String(Number(n.toFixed(8)));

/** One line about a leg, by what happened to it. */
export function describeLeg(l: PairLeg): string {
  const where = exchangeLabel(l.exchange);
  const verb = l.side === 'buy' ? 'bought' : 'sold';
  const cap = l.side === 'buy' ? 'Bought' : 'Sold';
  switch (l.state) {
    case 'filled':
      return `${cap} ${trim(l.filledSize)} on ${where}${l.avgFillPrice ? ` at ${l.avgFillPrice.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : ''}`;
    case 'partial':
      return `Partly ${verb} ${trim(l.filledSize)} on ${where}`;
    case 'open':
      return `Order on ${where} is still open or not filled yet. Check ${where}.`;
    case 'unconfirmed':
      return `${where} did not confirm this order. It may or may not have been placed: check ${where}.`;
    case 'not_sent':
      return `Order on ${where} was not sent`;
    default:
      return l.error?.message ?? `Order on ${where} was refused`;
  }
}
