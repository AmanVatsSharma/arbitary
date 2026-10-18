import type { ExchangeType, ScanOpportunity, SkipReason, TraderSettings } from '@arb-monitor/shared-types';
import { sizeFromBooks } from '../scanner/depth';

type Level = [number, number];

/** However high the setting is, one trade never buys more than this (USDT). */
export const LIVE_HARD_CAP_USD = 1000;

/** The guardrail checks each leg at its own reference price, which can differ a little from the book: keep this much room under the limit. */
export const LIMIT_MARGIN = 0.995;

export interface DecisionContext {
  now: number;
  settings: TraderSettings;
  feeBps: Record<ExchangeType, number>;
  /** When this pair last traded on this route (ms), if it did. */
  lastTradeAt: number | undefined;
  /** A trade was made on this gap and it has not closed and reopened since: its books were already used. */
  gapNeedsReset: boolean;
  tradesLastHour: number;
  /** Realised result so far today (UTC day), negative when losing. */
  realizedTodayUsd: number;
  /** What the two accounts can fund (USDT on the buy side, coins on the sell side): the real balances, in a dry run with the simulated fills applied. Null only when not checked (unit tests). */
  funding: { usdtFree: number; baseFree: number } | null;
  /** Both exchanges can place orders now (enabled and connected), in a dry run too: a route live could not trade is not simulated either. */
  venuesReady: boolean;
  /**
   * The most one leg may be worth (USDT) under the order limits: the per-order limit, and half of what is left of
   * today's budget, because a pair spends it on both legs. Null when not applied (unit tests).
   */
  legLimitUsd: number | null;
}

export type Decision =
  | { action: 'skip'; reason: SkipReason }
  | { action: 'trade'; qty: number; notionalUsd: number; expectedNetBps: number; expectedProfitUsd: number; avgBuy: number; avgSell: number };

/**
 * Whether to trade one opportunity right now, on freshly read order books. Cheap rules first, so the skip reason is the
 * most basic thing that is wrong. The size comes from walking both books (never more than the notional limit, the
 * hard cap, or what the accounts can fund), and the gap is judged AT THAT SIZE, after both fees, not at the top of the
 * book. Pure.
 */
export function decide(opp: ScanOpportunity, books: { asks: Level[]; bids: Level[] } | null, ctx: DecisionContext): Decision {
  const s = ctx.settings;
  const skip = (reason: SkipReason): Decision => ({ action: 'skip', reason });

  if (!s.allowedExchanges.includes(opp.buyExchange) || !s.allowedExchanges.includes(opp.sellExchange)) return skip('exchange_not_allowed');
  if (s.blockSymbols.includes(opp.symbol)) return skip('symbol_blocked');
  if (s.allowSymbols.length > 0 && !s.allowSymbols.includes(opp.symbol)) return skip('symbol_not_allowed');
  if (!ctx.venuesReady) return skip('not_enabled');
  if (ctx.realizedTodayUsd <= -s.maxDailyLossUsd) return skip('daily_loss');
  if (ctx.tradesLastHour >= s.maxTradesPerHour) return skip('rate_limit');
  if (ctx.gapNeedsReset) return skip('gap_already_traded');
  if (ctx.lastTradeAt !== undefined && ctx.now - ctx.lastTradeAt < s.cooldownSec * 1000) return skip('cooldown');
  if (!books) return skip('books_unavailable');

  const fb = ctx.feeBps[opp.buyExchange];
  const fs = ctx.feeBps[opp.sellExchange];
  let cap = Math.min(s.maxNotionalUsd, LIVE_HARD_CAP_USD);
  if (ctx.funding) {
    cap = Math.min(cap, ctx.funding.usdtFree / (1 + fb / 10_000), ctx.funding.baseFree * opp.buyAsk);
    if (!(cap >= 1)) return skip('not_fundable');
  }
  if (ctx.legLimitUsd !== null) {
    // The buy leg is checked at the ask and the sell leg at the bid; size the buy so that the dearer of the two still fits.
    const dearer = Math.max(opp.buyAsk, opp.sellBid);
    cap = Math.min(cap, ctx.legLimitUsd * (opp.buyAsk / dearer) * LIMIT_MARGIN);
    if (!(cap >= 1)) return skip('order_limit');
  }

  const sizing = sizeFromBooks(books.asks, books.bids, fb, fs, cap, ctx.now);
  if (!sizing) return skip('below_min_net');
  const expectedNetBps = ((sizing.avgSell * (1 - fs / 10_000) - sizing.avgBuy * (1 + fb / 10_000)) / sizing.avgBuy) * 10_000;
  if (expectedNetBps < s.minNetBps) return skip('below_min_net');
  if (sizing.netProfitUsd < s.minProfitUsd) return skip('below_min_profit');

  return {
    action: 'trade',
    qty: sizing.qty,
    notionalUsd: sizing.notionalUsd,
    expectedNetBps,
    expectedProfitUsd: sizing.netProfitUsd,
    avgBuy: sizing.avgBuy,
    avgSell: sizing.avgSell,
  };
}
