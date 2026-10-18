import type { TradeStatus } from '@arb-monitor/shared-types';
import { DUST_FRACTION, DUST_MIN_USD } from './pnl';

type Level = [number, number];

const EPS = 1e-9;

/** What the live path does before its orders leave: limit and balance checks on both exchanges (ms). An estimate. */
export const PREP_ALLOWANCE_MS = 200;
/** The round trip assumed for an exchange the latency probe has not measured (ms). */
export const ASSUMED_RTT_MS = 150;

/**
 * How long after the books were read the two market orders would reach the exchanges: the slower exchange's measured
 * round trip (or an assumed one) plus the time the guarded live path spends on its checks first. The simulation waits
 * this long, then re-reads the books, so a gap that was only there for an instant is judged as live would have met it.
 */
export function orderDelay(rttBuyMs: number | null, rttSellMs: number | null): { ms: number; measured: boolean; rttMs: number } {
  const known = [rttBuyMs, rttSellMs].filter((x): x is number => x !== null && Number.isFinite(x) && x >= 0);
  const measured = known.length === 2;
  const rttMs = measured ? Math.max(...known) : Math.max(ASSUMED_RTT_MS, ...known);
  return { ms: Math.round(rttMs + PREP_ALLOWANCE_MS), measured, rttMs: Math.round(rttMs) };
}

/** Takes `qty` from `levels` (best price first), as a market order would. `value` is price times size, before any fee. */
export function walk(levels: readonly Level[], qty: number): { filled: number; value: number } {
  let left = qty;
  let value = 0;
  for (const [price, size] of levels) {
    if (left <= EPS) break;
    const take = Math.min(left, size);
    value += take * price;
    left -= take;
  }
  return { filled: qty - Math.max(left, 0), value };
}

export interface PairSimulation {
  status: Extract<TradeStatus, 'simulated' | 'exposed_dust' | 'exposed' | 'none'>;
  /** After both taker fees, on the quantity both legs filled; a loss when the gap closed. */
  profitUsd: number;
  /** The same, in basis points of what the matched coins cost; null when nothing matched. */
  netBps: number | null;
  matchedQty: number;
  leftoverQty: number;
  leftoverSide: 'bought_more' | 'sold_more' | null;
  /** What the two market orders did to the accounts, as filled (the leftover included). */
  buyLeg: { filledQty: number; usdtSpent: number };
  sellLeg: { filledQty: number; usdtReceived: number };
}

/**
 * Fills a buy of `qty` on `asks` and a sell of `qty` on `bids`, both as market orders, and says what that made after the
 * taker fees. Where the books are too thin for the full quantity the two legs differ: the quantity both filled is valued,
 * the difference is a leftover that is reported and not valued (the same rule realizedProfit uses for a live pair). Pure.
 */
export function simulatePair(args: {
  asks: readonly Level[];
  bids: readonly Level[];
  qty: number;
  feeBuyBps: number;
  feeSellBps: number;
  /** The size the decision was made at, for the dust rule. */
  notionalUsd: number;
}): PairSimulation {
  const { asks, bids, qty, feeBuyBps, feeSellBps, notionalUsd } = args;
  const fb = 1 + feeBuyBps / 10_000;
  const fs = 1 - feeSellBps / 10_000;

  const bought = walk(asks, qty);
  const sold = walk(bids, qty);
  const matchedQty = Math.min(bought.filled, sold.filled);
  const matchedBuy = walk(asks, matchedQty);
  const matchedSell = walk(bids, matchedQty);
  const profitUsd = matchedSell.value * fs - matchedBuy.value * fb;
  const netBps = matchedBuy.value > 0 ? (profitUsd / matchedBuy.value) * 10_000 : null;

  const leftoverQty = Math.abs(bought.filled - sold.filled);
  const leftoverSide = leftoverQty <= EPS ? null : bought.filled > sold.filled ? 'bought_more' : 'sold_more';

  let status: PairSimulation['status'];
  if (bought.filled <= EPS && sold.filled <= EPS) {
    status = 'none';
  } else if (leftoverSide === null) {
    status = 'simulated';
  } else {
    const price = leftoverSide === 'bought_more' ? bought.value / bought.filled : sold.value / sold.filled;
    status = leftoverQty * price <= Math.max(DUST_MIN_USD, DUST_FRACTION * notionalUsd) ? 'exposed_dust' : 'exposed';
  }

  return {
    status,
    profitUsd,
    netBps,
    matchedQty,
    leftoverQty,
    leftoverSide,
    buyLeg: { filledQty: bought.filled, usdtSpent: bought.value * fb },
    sellLeg: { filledQty: sold.filled, usdtReceived: sold.value * fs },
  };
}

/** The note on a simulated trade: what was simulated, how the gap changed during the delay, and anything left over. */
export function describeSimulation(
  sim: PairSimulation,
  ctx: { base: string; delayMs: number; rttMs: number; measured: boolean; expectedNetBps: number },
): string {
  const rtt = ctx.measured ? `the slower exchange's round trip of ${ctx.rttMs} ms` : `an assumed round trip of ${ctx.rttMs} ms`;
  const parts = [
    `Simulated, not sent: waited ${ctx.delayMs} ms (${rtt} plus ${PREP_ALLOWANCE_MS} ms for the checks live makes first), re-read both order books and filled the two market orders on them.`,
  ];
  if (sim.netBps !== null) {
    parts.push(`The gap was ${ctx.expectedNetBps.toFixed(1)} bps after fees when decided and ${sim.netBps.toFixed(1)} bps when the orders would have arrived.`);
  } else {
    parts.push('Nothing matched on the books read after the delay.');
  }
  if (sim.leftoverSide) {
    const more = sim.leftoverSide === 'bought_more' ? 'more bought than sold' : 'more sold than bought';
    parts.push(`${sim.leftoverQty.toPrecision(6)} ${ctx.base} ${more}; the leftover is not valued.`);
  }
  return parts.join(' ');
}
