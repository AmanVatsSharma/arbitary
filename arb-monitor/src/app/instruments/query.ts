import type { ExchangeType } from '@arb-monitor/shared-types';
import type { Parsed } from '../microstructure/query';
import { ALL_VENUES } from '../execution/venues/enabled-venues';

const MAX_Q = 20;
const MAX_LIMIT = 200;
const Q_CHARS = /^[A-Za-z0-9 ._-]*$/;
const SYMBOL = /^[A-Z0-9]{2,15}USDT$/;

function exchange(raw: unknown, name: string): Parsed<ExchangeType> {
  if (raw === undefined || raw === '') return { ok: true, value: 'binance' };
  const v = typeof raw === 'string' ? raw.toLowerCase() : '';
  return (ALL_VENUES as readonly string[]).includes(v)
    ? { ok: true, value: v as ExchangeType }
    : { ok: false, message: `${name} must be one of ${ALL_VENUES.join(', ')}` };
}

/** `GET /api/instruments?exchange=&q=&limit=`. Every parameter is validated; nothing untrusted reaches the service. */
export function parseSearchQuery(query: Record<string, unknown>): Parsed<{ exchange: ExchangeType; q: string; limit: number }> {
  const ex = exchange(query.exchange, 'exchange');
  if (ex.ok === false) return ex;

  const rawQ = query.q;
  if (rawQ !== undefined && typeof rawQ !== 'string') return { ok: false, message: 'q must be text' };
  const q = typeof rawQ === 'string' ? rawQ.trim() : '';
  if (q.length > MAX_Q) return { ok: false, message: `q can be at most ${MAX_Q} characters` };
  if (!Q_CHARS.test(q)) return { ok: false, message: 'q can only contain letters, digits, space, dot, dash and underscore' };

  let limit = 50;
  if (query.limit !== undefined && query.limit !== '') {
    const n = Number(query.limit);
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) return { ok: false, message: `limit must be a whole number from 1 to ${MAX_LIMIT}` };
    limit = n;
  }
  return { ok: true, value: { exchange: ex.value, q, limit } };
}

/** `GET /api/instruments/:exchange/:symbol`. */
export function parseSymbolParams(rawExchange: string, rawSymbol: string): Parsed<{ exchange: ExchangeType; symbol: string }> {
  const ex = exchange(rawExchange === '' ? 'invalid' : rawExchange, 'exchange');
  if (ex.ok === false) return ex;
  const symbol = rawSymbol.toUpperCase();
  if (!SYMBOL.test(symbol)) return { ok: false, message: 'symbol must be a USDT-quoted symbol such as ETHUSDT' };
  return { ok: true, value: { exchange: ex.value, symbol } };
}
