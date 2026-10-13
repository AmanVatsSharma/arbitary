import type { ExchangeType, HistoryOrder, HistoryStatusGroup, LedgerStatus, OrderSource, PairStatus } from '@arb-monitor/shared-types';
import { fmtDecimal, fmtMoney } from './format';

/** Pure wording and request-building for the order history page. Days are UTC, like the daily order limit. */

const DAY_MS = 86_400_000;
const startOf = (day: string): number => Date.parse(`${day}T00:00:00.000Z`);
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const shiftDay = (day: string, n: number): string => dayOf(startOf(day) + n * DAY_MS);
export const isFutureDay = (day: string, today: string): boolean => day > today;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Today, Tue 13 Oct 2026", "Yesterday, Mon 12 Oct 2026", then just the weekday and date. */
export function dayLabel(day: string, today: string): string {
  const d = new Date(startOf(day));
  const text = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (day === today) return `Today, ${text}`;
  if (day === shiftDay(today, -1)) return `Yesterday, ${text}`;
  return text;
}

const STATUS: Record<LedgerStatus, string> = {
  pending: 'Sending',
  submitted: 'Open',
  open: 'Open',
  partially_filled: 'Partly filled',
  filled: 'Filled',
  cancelled: 'Cancelled',
  failed: 'Failed',
  unknown: 'Not confirmed',
};
export const statusLabel = (s: LedgerStatus): string => STATUS[s] ?? s;

export type Tone = 'buy' | 'sell' | 'warn' | 'accent' | 'neutral';
export function statusTone(s: LedgerStatus): Tone {
  if (s === 'filled') return 'buy';
  if (s === 'failed') return 'sell';
  if (s === 'unknown') return 'warn';
  if (s === 'cancelled') return 'neutral';
  return 'accent';
}

export const sourceLabel = (s: OrderSource): string => ({ manual: 'Order ticket', pair: 'Two-leg ticket', trader: 'Auto-trader' })[s];

export const pairStatusLabel = (s: PairStatus): string => ({ complete: 'Complete', exposed: 'Coin left over', failed: 'Nothing filled', open: 'Still open' })[s];

/** Green or red by sign; a result that rounds to $0.00 has no colour. */
export const netTone = (n: number): 'buy' | 'sell' | undefined => (Math.abs(n) < 0.005 ? undefined : n > 0 ? 'buy' : 'sell');

/** What traded: "0.00006 at 83,570.84", the size alone when the price is not known, and a dash when nothing filled. */
export function fillText(o: HistoryOrder): string {
  if (!(o.filledSize > 0)) return '-';
  return o.avgFillPrice !== null ? `${fmtDecimal(o.filledSize)} at ${fmtDecimal(o.avgFillPrice)}` : fmtDecimal(o.filledSize);
}

/** The fee in dollars (to four decimals while it is under a cent), a dash with no fills, and a note when it was not paid in dollars. */
export function feeLabel(o: HistoryOrder): string {
  if (o.fills.length === 0) return '-';
  if (o.feeUsd === null) return 'not in USD';
  if (o.feeUsd === 0) return '$0.00';
  if (o.feeUsd < 0.01) return `$${o.feeUsd.toFixed(4).replace(/0+$/, '')}`;
  return fmtMoney(o.feeUsd);
}

export interface HistoryFilters {
  day: string;
  exchange: '' | ExchangeType;
  status: HistoryStatusGroup;
  side: '' | 'buy' | 'sell';
  symbol: string;
  source: '' | OrderSource;
}

export const defaultFilters = (today: string): HistoryFilters => ({ day: today, exchange: '', status: 'all', side: '', symbol: '', source: '' });

/** True when anything other than the day narrows the list (so the page can offer to clear it). */
export const filtersActive = (f: HistoryFilters): boolean => f.exchange !== '' || f.status !== 'all' || f.side !== '' || f.symbol.trim() !== '' || f.source !== '';

const SYMBOL = /^[A-Z0-9]{1,15}$/;

/** The query string of an orders request: only what is set, a symbol that could not be one left out. */
export function filtersToQuery(f: HistoryFilters, limit: number, offset: number): string {
  const parts = [`day=${f.day}`];
  if (f.exchange) parts.push(`exchange=${f.exchange}`);
  if (f.status !== 'all') parts.push(`status=${f.status}`);
  if (f.side) parts.push(`side=${f.side}`);
  const symbol = f.symbol.trim().toUpperCase();
  if (SYMBOL.test(symbol)) parts.push(`symbol=${symbol}`);
  if (f.source) parts.push(`source=${f.source}`);
  parts.push(`limit=${limit}`, `offset=${offset}`);
  return parts.join('&');
}
