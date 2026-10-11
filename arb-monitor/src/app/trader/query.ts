import type { Parsed } from '../microstructure/query';

type Query = Record<string, unknown>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function whole(raw: unknown, name: string, def: number, min: number, max: number): Parsed<number> {
  if (raw === undefined || raw === '') return { ok: true, value: def };
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? { ok: true, value: n } : { ok: false, message: `${name} must be a whole number from ${min} to ${max}` };
}

/** (`=== false` because the backend tsconfig is non-strict and truthiness does not narrow.) */
export function parseTradesQuery(q: Query): Parsed<{ limit: number; mode: 'dry_run' | 'live' | undefined }> {
  const limit = whole(q.limit, 'limit', 100, 1, 500);
  if (limit.ok === false) return limit;
  const mode = q.mode;
  if (mode !== undefined && mode !== '' && mode !== 'dry_run' && mode !== 'live') return { ok: false, message: 'mode must be dry_run or live' };
  return { ok: true, value: { limit: limit.value, mode: mode === 'dry_run' || mode === 'live' ? mode : undefined } };
}

export function parseSummaryQuery(q: Query): Parsed<{ hours: number }> {
  const hours = whole(q.hours, 'hours', 24, 1, 720);
  return hours.ok === false ? hours : { ok: true, value: { hours: hours.value } };
}

/** The only two tables the data page may delete from. */
export const PRUNABLE = ['arb_shadow', 'arb_bot_trades'] as const;
export type Prunable = (typeof PRUNABLE)[number];

export function parsePruneBody(body: unknown): Parsed<{ table: Prunable; olderThanDays: number }> {
  if (!isRecord(body)) return { ok: false, message: 'Send {"table": "arb_shadow" | "arb_bot_trades", "olderThanDays": number}.' };
  if (!(PRUNABLE as readonly unknown[]).includes(body.table)) return { ok: false, message: 'table must be arb_shadow or arb_bot_trades: nothing else can be deleted here.' };
  const d = body.olderThanDays;
  if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 3650) return { ok: false, message: 'olderThanDays must be a whole number from 1 to 3650.' };
  return { ok: true, value: { table: body.table as Prunable, olderThanDays: d } };
}

export function parseExportQuery(q: Query): Parsed<{ table: 'shadow' | 'trades'; hours: number }> {
  if (q.table !== 'shadow' && q.table !== 'trades') return { ok: false, message: 'table must be shadow or trades' };
  const hours = whole(q.hours, 'hours', 168, 1, 8760);
  return hours.ok === false ? hours : { ok: true, value: { table: q.table, hours: hours.value } };
}
