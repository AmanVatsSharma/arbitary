import type { Parsed } from '../microstructure/query';
import type { OpportunityQuery } from './scanner.service';

type Query = Record<string, unknown>;

const MAX_ROWS = 500;
const MAX_BPS = 10_000;

function rows(q: Query, name: string, def: number): Parsed<number> {
  const raw = q[name];
  if (raw === undefined || raw === '') return { ok: true, value: def };
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_ROWS ? { ok: true, value: n } : { ok: false, message: `${name} must be a whole number from 1 to ${MAX_ROWS}` };
}

/** Validates what the scanner endpoints accept. (`=== false` because the backend tsconfig is non-strict.) */
export function parseOpportunitiesQuery(q: Query): Parsed<OpportunityQuery> {
  const limit = rows(q, 'limit', 50);
  if (limit.ok === false) return limit;

  let minNetBps = -1000;
  if (q.minNetBps !== undefined && q.minNetBps !== '') {
    const n = Number(q.minNetBps);
    if (!Number.isFinite(n) || Math.abs(n) > MAX_BPS) return { ok: false, message: `minNetBps must be a number between -${MAX_BPS} and ${MAX_BPS}` };
    minNetBps = n;
  }

  let includeFlagged = false;
  if (q.flagged !== undefined && q.flagged !== '') {
    if (q.flagged !== 'true' && q.flagged !== 'false') return { ok: false, message: 'flagged must be true or false' };
    includeFlagged = q.flagged === 'true';
  }
  return { ok: true, value: { limit: limit.value, minNetBps, includeFlagged } };
}

export function parseShadowQuery(q: Query): Parsed<{ limit: number }> {
  const limit = rows(q, 'limit', 100);
  return limit.ok === false ? limit : { ok: true, value: { limit: limit.value } };
}
