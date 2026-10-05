import type { Confidence, ExchangeType, PairLeadLag } from '@arb-monitor/shared-types';
import { exchangeLabel } from './exchange-meta';

/** Signed basis points: +0.31 bps. Very small values keep three decimals so they never read as zero. */
export function fmtBps(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  if (v === 0) return '0.00 bps';
  const digits = Math.abs(v) < 0.01 ? 3 : 2;
  return `${v > 0 ? '+' : '-'}${Math.abs(v).toFixed(digits)} bps`;
}

/** A lag in whole milliseconds; anything under 1 ms is "<1 ms", never a bare zero. */
export function fmtLagMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '-';
  const r = Math.round(Math.abs(ms));
  return r < 1 ? '<1 ms' : `${r} ms`;
}

/** A gap between updates: ms, or seconds once it is long. */
export function fmtGapMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '-';
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)} s`;
  return ms < 1 ? '<1 ms' : `${Math.round(ms)} ms`;
}

/**
 * "Quote age on arrival" is our receive time minus the exchange's own timestamp. It can never be
 * negative in reality, so a negative value means this computer's clock is behind the exchange's and
 * the figure says nothing about the feed. Lead-lag itself is unaffected (one local clock for all venues).
 */
export function fmtQuoteAge(ms: number | null | undefined): { text: string; note?: string } {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return { text: 'n/a' };
  if (ms >= 0) return { text: `${ms} ms` };
  const behind = Math.max(10, Math.round(Math.abs(ms) / 10) * 10);
  return {
    text: 'Clock differs',
    note: `This computer's clock is about ${behind} ms behind the exchange's, so quote age cannot be measured here. The lead-lag results are not affected: every venue is timed on this one clock.`,
  };
}

export function windowLabel(sec: number): string {
  if (sec >= 60 && sec % 60 === 0) return `${sec / 60} min`;
  return `${sec} s`;
}

export function confidenceLabel(c: Confidence): string {
  return { high: 'High', moderate: 'Moderate', low: 'Low', none: 'No signal' }[c];
}

const roundTo10 = (ms: number) => Math.max(10, Math.round(ms / 10) * 10);

/** One sentence about a pair, from the reader's side: who is ahead, by how much, or that nothing is reliable. */
export function pairSentence(p: PairLeadLag): string {
  const A = exchangeLabel(p.a);
  const B = exchangeLabel(p.b);
  if (p.confidence === 'none' || p.lagMs === null || p.relation === 'unclear') {
    return `No reliable timing relationship between ${A} and ${B}`;
  }
  if (p.relation === 'simultaneous') return `${A} and ${B} move together`;
  const ahead = p.relation === 'a-leads' ? A : B;
  const behind = p.relation === 'a-leads' ? B : A;
  return `${ahead} is ahead of ${behind} by about ${roundTo10(Math.abs(p.lagMs))} ms`;
}

export type MatrixKind = 'ahead' | 'behind' | 'together' | 'none';

export interface MatrixCell {
  row: ExchangeType;
  col: ExchangeType;
  kind: MatrixKind;
  /** For 'ahead': how many ms the row venue's moves precede the column venue's. */
  lagMs?: number;
  confidence?: Confidence;
}

/**
 * One cell per ordered pair of venues, read as "row is ahead of column by X ms". Only the cell where
 * the row venue is actually ahead carries a value; its mirror is "behind". Ties and pairs with no
 * reliable relationship are marked as such rather than shown as zero.
 */
export function lagMatrix(venues: ExchangeType[], pairs: PairLeadLag[]): MatrixCell[] {
  const find = (x: ExchangeType, y: ExchangeType) =>
    pairs.find((p) => (p.a === x && p.b === y) || (p.a === y && p.b === x));
  const cells: MatrixCell[] = [];
  for (const row of venues) {
    for (const col of venues) {
      if (row === col) continue;
      const p = find(row, col);
      if (!p || p.confidence === 'none' || p.lagMs === null || p.relation === 'unclear') {
        cells.push({ row, col, kind: 'none' });
      } else if (p.relation === 'simultaneous') {
        cells.push({ row, col, kind: 'together', confidence: p.confidence });
      } else {
        const rowIsAhead = (p.relation === 'a-leads' && p.a === row) || (p.relation === 'b-leads' && p.b === row);
        cells.push(
          rowIsAhead
            ? { row, col, kind: 'ahead', lagMs: Math.abs(p.lagMs), confidence: p.confidence }
            : { row, col, kind: 'behind', confidence: p.confidence },
        );
      }
    }
  }
  return cells;
}

/** The server refuses an overview over more than this many time steps (it is CPU-heavy on a shared server). */
export const MAX_OVERVIEW_STEPS = 20_000;

export const binAllowed = (windowSec: number, binMs: number): boolean => (windowSec * 1000) / binMs <= MAX_OVERVIEW_STEPS;

