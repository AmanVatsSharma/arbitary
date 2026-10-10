import type { ExchangeType, ScanFlag, ScanOpportunity } from '@arb-monitor/shared-types';
import { spreadBps } from '../instruments/types';

/** One exchange's top of book for one symbol, as the instruments snapshot holds it. */
export interface ScanQuote {
  exchange: ExchangeType;
  symbol: string;
  base: string;
  bid: number;
  ask: number;
  volume24hUsd: number | null;
  /** Milliseconds since the price was received. */
  ageMs: number;
}

export interface ScanOptions {
  /** Taker fee per exchange, in basis points. */
  feeBps: Record<ExchangeType, number>;
  /** A quote older than this is ignored. */
  maxAgeMs: number;
  /** A leg with less 24h volume (USDT) than this is flagged thin. */
  minVolumeUsd: number;
  /** A gross gap wider than this is flagged suspicious. */
  maxGrossBps: number;
  /** A venue whose own bid-ask gap is wider than this is flagged. */
  maxSpreadBps: number;
}

const usable = (q: ScanQuote, maxAgeMs: number): boolean =>
  Number.isFinite(q.ageMs) && q.ageMs >= 0 && q.ageMs <= maxAgeMs && spreadBps(q.bid, q.ask) !== null;

/**
 * For every symbol on two or more exchanges: the best way to buy on one and sell on another, from top-of-book
 * prices, with taker fees on both legs (the same arithmetic as `quotes/ArbitrageService`):
 *   gross = (bid_sell - ask_buy) / ask_buy
 *   net   = (bid_sell * (1 - fee_sell) - ask_buy * (1 + fee_buy)) / ask_buy
 * Pure. A row that should not be trusted is flagged, never dropped, so the page can show why.
 */
export function scanQuotes(
  quotes: readonly ScanQuote[],
  opts: ScanOptions,
): { items: ScanOpportunity[]; symbolsScanned: number; profitableNow: number } {
  const bySymbol = new Map<string, ScanQuote[]>();
  for (const q of quotes) {
    if (!usable(q, opts.maxAgeMs)) continue;
    const list = bySymbol.get(q.symbol);
    if (list) list.push(q);
    else bySymbol.set(q.symbol, [q]);
  }

  const items: ScanOpportunity[] = [];
  let symbolsScanned = 0;
  for (const [symbol, list] of bySymbol) {
    if (new Set(list.map((q) => q.exchange)).size < 2) continue;
    symbolsScanned++;

    let best: { buy: ScanQuote; sell: ScanQuote; netBps: number } | null = null;
    for (const buy of list) {
      for (const sell of list) {
        if (buy.exchange === sell.exchange) continue;
        const fb = opts.feeBps[buy.exchange] / 10_000;
        const fs = opts.feeBps[sell.exchange] / 10_000;
        const netBps = ((sell.bid * (1 - fs) - buy.ask * (1 + fb)) / buy.ask) * 10_000;
        if (!best || netBps > best.netBps) best = { buy, sell, netBps };
      }
    }
    if (!best) continue;

    const { buy, sell } = best;
    const grossBps = ((sell.bid - buy.ask) / buy.ask) * 10_000;
    const flags: ScanFlag[] = [];
    if (grossBps > opts.maxGrossBps) flags.push('suspicious_gap');
    const volumes = [buy.volume24hUsd, sell.volume24hUsd];
    if (volumes.some((v) => v !== null && v < opts.minVolumeUsd)) flags.push('thin');
    if (volumes.some((v) => v === null)) flags.push('volume_unknown');
    const spreads = [spreadBps(buy.bid, buy.ask), spreadBps(sell.bid, sell.ask)];
    if (spreads.some((s) => s !== null && s > opts.maxSpreadBps)) flags.push('wide_spread');

    items.push({
      symbol,
      base: buy.base,
      buyExchange: buy.exchange,
      sellExchange: sell.exchange,
      buyAsk: buy.ask,
      sellBid: sell.bid,
      grossBps,
      netBps: best.netBps,
      feeBps: opts.feeBps[buy.exchange] + opts.feeBps[sell.exchange],
      buyVolume24hUsd: buy.volume24hUsd,
      sellVolume24hUsd: sell.volume24hUsd,
      worstAgeMs: Math.max(buy.ageMs, sell.ageMs),
      flags,
    });
  }

  items.sort((a, b) => b.netBps - a.netBps);
  return { items, symbolsScanned, profitableNow: items.filter((i) => i.netBps > 0 && i.flags.length === 0).length };
}
