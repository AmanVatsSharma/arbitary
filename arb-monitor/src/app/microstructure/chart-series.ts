import type { ChartSeries, ExchangeType } from '@arb-monitor/shared-types';
import { gridFor, resampleBook } from './leadlag';
import { TickSeries, VENUES } from './tick';

/** Time step for a chart of `windowSec` with about `targetPoints` points: a multiple of 25 ms, never finer. */
export function chartBinMs(windowSec: number, targetPoints: number): number {
  const raw = (windowSec * 1000) / Math.max(1, targetPoints);
  return Math.max(25, Math.ceil(raw / 25) * 25);
}

const round3 = (v: number): number | null => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);

export interface ChartOptions {
  symbol: string;
  endMs: number;
  windowSec: number;
  targetPoints?: number;
  maxStaleMs?: number;
}

/**
 * Aligned series for the charts:
 *  - rebasedBps: each venue's mid vs one COMMON starting level, so a persistent price gap between
 *    venues is visible rather than hidden by rebasing each line to zero on its own;
 *  - deviationBps: each venue's mid vs the average of the venues at that same instant;
 *  - spreadBps: the venue's own bid-ask spread.
 */
export function buildChartSeries(
  data: Partial<Record<ExchangeType, TickSeries>>,
  o: ChartOptions,
): ChartSeries {
  const binMs = chartBinMs(o.windowSec, o.targetPoints ?? 600);
  const grid = gridFor(o.endMs, o.windowSec, binMs);
  const n = grid.bins;
  const t = Array.from({ length: n }, (_, k) => grid.startMs + k * binMs);

  const books = new Map<ExchangeType, { bid: Float64Array; ask: Float64Array; mid: Float64Array }>();
  for (const v of VENUES) {
    const s = data[v];
    if (!s || s.t.length === 0) continue;
    const { bid, ask } = resampleBook(s, grid, o.maxStaleMs ?? 30_000);
    const mid = new Float64Array(n);
    for (let k = 0; k < n; k++) mid[k] = (bid[k] + ask[k]) / 2;
    if (mid.every(Number.isNaN)) continue;
    books.set(v, { bid, ask, mid });
  }
  const present = [...books.keys()];

  // Common starting level: the first moment every venue has a price (or, failing that, two or more).
  let ref: number | null = null;
  for (const need of [present.length, 2]) {
    if (need < 2) continue;
    for (let k = 0; k < n && ref === null; k++) {
      const vals = present.map((v) => books.get(v)!.mid[k]).filter(Number.isFinite);
      if (vals.length >= need) ref = vals.reduce((s, x) => s + x, 0) / vals.length;
    }
    if (ref !== null) break;
  }

  const avg = new Float64Array(n).fill(NaN);
  for (let k = 0; k < n; k++) {
    const vals = present.map((v) => books.get(v)!.mid[k]).filter(Number.isFinite);
    if (vals.length >= 2) avg[k] = vals.reduce((s, x) => s + x, 0) / vals.length;
  }

  const venues: ChartSeries['venues'] = {};
  for (const v of present) {
    const b = books.get(v)!;
    venues[v] = {
      rebasedBps: Array.from(b.mid, (m) => (ref !== null && m > 0 ? round3(1e4 * Math.log(m / ref)) : null)),
      deviationBps: Array.from(b.mid, (m, k) => (m > 0 && avg[k] > 0 ? round3(1e4 * Math.log(m / avg[k])) : null)),
      spreadBps: Array.from(b.mid, (m, k) => (m > 0 ? round3(((b.ask[k] - b.bid[k]) / m) * 1e4) : null)),
    };
  }

  return { symbol: o.symbol, generatedAt: o.endMs, windowSec: o.windowSec, binMs, t, venues };
}
