import type { ChartInterval, ExchangeType } from '@arb-monitor/shared-types';
import { INTERVAL_MS } from './endpoints';
import type { Parsed } from '../microstructure/query';
import { ALL_VENUES } from '../execution/venues/enabled-venues';

type Query = Record<string, unknown>;

// Types only come from @arb-monitor/shared-types: the deployed API has no such package at runtime.
const INTERVALS = Object.keys(INTERVAL_MS) as ChartInterval[];
const SYMBOL = /^[A-Z0-9]{2,15}USDT$/;
/** A millisecond timestamp far beyond any real candle, so a nonsense number is refused rather than sent on. */
const MAX_TIME_MS = 8_640_000_000_000;

function exchange(q: Query): Parsed<ExchangeType> {
  const raw = q.exchange;
  if (raw === undefined || raw === '') return { ok: true, value: 'binance' };
  const v = typeof raw === 'string' ? raw.toLowerCase() : '';
  return (ALL_VENUES as readonly string[]).includes(v)
    ? { ok: true, value: v as ExchangeType }
    : { ok: false, message: `exchange must be one of ${ALL_VENUES.join(', ')}` };
}

function symbol(q: Query): Parsed<string> {
  const raw = q.symbol;
  if (typeof raw !== 'string' || raw === '') return { ok: false, message: 'symbol is required, for example ETHUSDT' };
  const v = raw.toUpperCase();
  return SYMBOL.test(v) ? { ok: true, value: v } : { ok: false, message: 'symbol must be a USDT symbol such as ETHUSDT' };
}

function count(q: Query, name: string, def: number, max: number): Parsed<number> {
  const raw = q[name];
  if (raw === undefined || raw === '') return { ok: true, value: def };
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= max ? { ok: true, value: n } : { ok: false, message: `${name} must be a whole number from 1 to ${max}` };
}

/** Fails with the first error. (`=== false` because the backend tsconfig is non-strict and truthiness does not narrow.) */
function all<T extends Record<string, Parsed<any>>>(fields: T): Parsed<{ [K in keyof T]: T[K] extends Parsed<infer U> ? U : never }> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(fields)) {
    if (p.ok === false) return p;
    out[k] = p.value;
  }
  return { ok: true, value: out as never };
}

export function parseCandlesQuery(q: Query) {
  const interval = (): Parsed<ChartInterval> => {
    const raw = q.interval;
    if (raw === undefined || raw === '') return { ok: true, value: '15m' };
    return typeof raw === 'string' && (INTERVALS as readonly string[]).includes(raw)
      ? { ok: true, value: raw as ChartInterval }
      : { ok: false, message: `interval must be one of ${INTERVALS.join(', ')}` };
  };
  const before = (): Parsed<number | undefined> => {
    const raw = q.before;
    if (raw === undefined || raw === '') return { ok: true, value: undefined };
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 && n <= MAX_TIME_MS ? { ok: true, value: n } : { ok: false, message: 'before must be a time in milliseconds' };
  };
  return all({ exchange: exchange(q), symbol: symbol(q), interval: interval(), limit: count(q, 'limit', 300, 1500), before: before() });
}

export const parseDepthQuery = (q: Query) => all({ exchange: exchange(q), symbol: symbol(q), levels: count(q, 'levels', 20, 50) });

export const parseTradesQuery = (q: Query) => all({ exchange: exchange(q), symbol: symbol(q), limit: count(q, 'limit', 50, 100) });
