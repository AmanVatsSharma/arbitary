import type { ScanSizing } from '@arb-monitor/shared-types';

type Level = [number, number];

const EPS = 1e-12;

/**
 * How much of a gap can really be traded. Buy from `asks` (lowest price first) and sell into `bids` (highest first),
 * unit by unit across the levels, for as long as the next unit still nets positive after both taker fees, and no
 * further than `maxNotionalUsd` of buying. The result is the quantity, what it costs, the average fill prices and the
 * expected net profit in USDT; null when there is nothing profitable to trade. Pure.
 */
export function sizeFromBooks(
  asks: readonly Level[],
  bids: readonly Level[],
  feeBuyBps: number,
  feeSellBps: number,
  maxNotionalUsd: number,
  at: number,
): ScanSizing | null {
  const fb = 1 + feeBuyBps / 10_000;
  const fs = 1 - feeSellBps / 10_000;
  let i = 0;
  let j = 0;
  let askLeft = asks[0]?.[1] ?? 0;
  let bidLeft = bids[0]?.[1] ?? 0;
  let qty = 0;
  let spent = 0; // buy side, before fees
  let earned = 0; // sell side, before fees
  let cost = 0; // buy side with fee
  let revenue = 0; // sell side net of fee
  let capped = false;

  while (i < asks.length && j < bids.length) {
    if (askLeft <= EPS) {
      askLeft = asks[++i]?.[1] ?? 0;
      continue;
    }
    if (bidLeft <= EPS) {
      bidLeft = bids[++j]?.[1] ?? 0;
      continue;
    }
    const buyPrice = asks[i][0];
    const sellPrice = bids[j][0];
    if (!(sellPrice * fs > buyPrice * fb)) break; // the next unit would lose money

    const room = (maxNotionalUsd - spent) / buyPrice;
    if (room <= EPS) {
      capped = true;
      break;
    }
    const take = Math.min(askLeft, bidLeft, room);
    if (take >= room - EPS && room < Math.min(askLeft, bidLeft)) capped = true;
    qty += take;
    spent += take * buyPrice;
    earned += take * sellPrice;
    cost += take * buyPrice * fb;
    revenue += take * sellPrice * fs;
    askLeft -= take;
    bidLeft -= take;
    if (capped) break;
  }

  if (qty <= EPS) return null;
  return { qty, notionalUsd: spent, netProfitUsd: revenue - cost, avgBuy: spent / qty, avgSell: earned / qty, at, cappedByLimit: capped };
}
