import type { ExchangeType, HistoryStatusGroup, OrderSource } from '@arb-monitor/shared-types';
import { ALL_VENUES } from '../execution/venues/enabled-venues';
import type { Parsed } from '../microstructure/query';
import { dayOf, daysBetween, isDay, MAX_RANGE_DAYS, startOfDay } from './summary';

type Query = Record<string, unknown>;

const STATUS: readonly HistoryStatusGroup[] = ['all', 'filled', 'open', 'cancelled', 'failed', 'unconfirmed'];
const SOURCES: readonly OrderSource[] = ['manual', 'pair', 'trader'];
const SYMBOL = /^[A-Z0-9]{1,15}$/;
const DAY_MS = 86_400_000;

export interface OrdersQuery {
  from: string;
  to: string;
  exchange: ExchangeType | undefined;
  statusGroup: HistoryStatusGroup;
  side: 'buy' | 'sell' | undefined;
  symbol: string | undefined;
  source: OrderSource | undefined;
  limit: number;
  offset: number;
}

const text = (q: Query, name: string): string | undefined => {
  const raw = q[name];
  if (raw === undefined || raw === '') return undefined;
  return typeof raw === 'string' ? raw : String(Array.isArray(raw) ? raw[0] : raw);
};

function whole(q: Query, name: string, def: number, min: number, max: number): Parsed<number> {
  const raw = text(q, name);
  if (raw === undefined) return { ok: true, value: def };
  const v = Number(raw);
  if (!Number.isInteger(v)) return { ok: false, message: `${name} must be a whole number` };
  if (v < min || v > max) return { ok: false, message: `${name} must be between ${min} and ${max}` };
  return { ok: true, value: v };
}

/** The day range of a request, defaulting both ends to today; `day=` names a single day. Today is passed in so this stays pure. */
function range(q: Query, today: string): Parsed<{ from: string; to: string }> {
  const single = text(q, 'day');
  const from = single ?? text(q, 'from') ?? today;
  const to = single ?? text(q, 'to') ?? from;
  if (!isDay(from)) return { ok: false, message: 'from must be a day written YYYY-MM-DD' };
  if (!isDay(to)) return { ok: false, message: 'to must be a day written YYYY-MM-DD' };
  if (to < from) return { ok: false, message: 'from must not be after to' };
  if (to > today) return { ok: false, message: 'to cannot be a day that has not happened yet' };
  if (daysBetween(from, to).length === 0) return { ok: false, message: `the range is too wide: ask for at most ${MAX_RANGE_DAYS} days` };
  return { ok: true, value: { from, to } };
}

export function parseOrdersQuery(q: Query, today: string): Parsed<OrdersQuery> {
  const r = range(q, today);
  if (r.ok === false) return r;

  const exchangeRaw = text(q, 'exchange')?.toLowerCase();
  if (exchangeRaw !== undefined && !(ALL_VENUES as readonly string[]).includes(exchangeRaw)) {
    return { ok: false, message: `exchange must be one of ${ALL_VENUES.join(', ')}` };
  }
  const status = (text(q, 'status')?.toLowerCase() ?? 'all') as HistoryStatusGroup;
  if (!STATUS.includes(status)) return { ok: false, message: `status must be one of ${STATUS.join(', ')}` };
  const sideRaw = text(q, 'side')?.toLowerCase();
  if (sideRaw !== undefined && sideRaw !== 'buy' && sideRaw !== 'sell') return { ok: false, message: 'side must be buy or sell' };
  const symbolRaw = text(q, 'symbol')?.toUpperCase();
  if (symbolRaw !== undefined && !SYMBOL.test(symbolRaw)) return { ok: false, message: 'symbol must be up to 15 letters and digits' };
  const sourceRaw = text(q, 'source')?.toLowerCase();
  if (sourceRaw !== undefined && !(SOURCES as readonly string[]).includes(sourceRaw)) return { ok: false, message: `source must be one of ${SOURCES.join(', ')}` };
  const limit = whole(q, 'limit', 100, 1, 500);
  if (limit.ok === false) return limit;
  const offset = whole(q, 'offset', 0, 0, 1_000_000);
  if (offset.ok === false) return offset;

  return {
    ok: true,
    value: {
      from: r.value.from,
      to: r.value.to,
      exchange: exchangeRaw as ExchangeType | undefined,
      statusGroup: status,
      side: sideRaw as 'buy' | 'sell' | undefined,
      symbol: symbolRaw,
      source: sourceRaw as OrderSource | undefined,
      limit: limit.value,
      offset: offset.value,
    },
  };
}

export function parsePairsQuery(q: Query, today: string): Parsed<{ from: string; to: string }> {
  return range(q, today);
}

/** The last N days ending today (UTC). */
export function parseDaysQuery(q: Query, today: string): Parsed<{ days: number; from: string; to: string }> {
  const days = whole(q, 'days', 30, 1, MAX_RANGE_DAYS);
  if (days.ok === false) return days;
  return { ok: true, value: { days: days.value, from: dayOf(startOfDay(today) - (days.value - 1) * DAY_MS), to: today } };
}
