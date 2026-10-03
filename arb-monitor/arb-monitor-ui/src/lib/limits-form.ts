import type { OrderLimits } from '../hooks/useLimits';

/**
 * Client-side mirror of the backend's `parseLimits` (src/app/settings/limits.ts), so mistakes are
 * caught before a round trip. The server stays the authority and re-validates everything.
 */
export interface LimitsFormInput {
  symbols: string;
  maxOrderUsd: string;
  maxDailyUsd: string;
}

export type LimitsField = keyof LimitsFormInput;
export type LimitsFormResult =
  | { ok: true; value: OrderLimits }
  | { ok: false; errors: Partial<Record<LimitsField, string>> };

const SYMBOL_RE = /^[A-Z0-9]{2,15}USDT$/;
const AMOUNT_RE = /^\d+(\.\d+)?$/;
const MAX_USD = 10_000_000;
const MAX_SYMBOLS = 20;

const splitSymbols = (text: string) =>
  text
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

/** Upper-cases, trims and re-joins a comma-separated symbol list (applied when the field loses focus). */
export const normaliseSymbolsInput = (text: string) => splitSymbols(text).join(', ');

function amount(text: string, label: string): { value: number } | { error: string } {
  const t = text.trim();
  if (!AMOUNT_RE.test(t)) return { error: `${label} must be a positive number` };
  const value = Number(t);
  if (value <= 0) return { error: `${label} must be a positive number` };
  if (value > MAX_USD) return { error: `${label} cannot exceed $${MAX_USD.toLocaleString('en-US')}` };
  return { value };
}

export function parseLimitsForm(input: LimitsFormInput): LimitsFormResult {
  const errors: Partial<Record<LimitsField, string>> = {};

  const symbols = [...new Set(splitSymbols(input.symbols))];
  if (symbols.length === 0) errors.symbols = 'At least one symbol is required';
  else if (symbols.length > MAX_SYMBOLS) errors.symbols = `At most ${MAX_SYMBOLS} symbols are allowed`;
  else {
    const bad = symbols.find((s) => !SYMBOL_RE.test(s));
    if (bad) errors.symbols = `"${bad}" is not a valid USDT-quoted symbol (example: BTCUSDT)`;
  }

  const order = amount(input.maxOrderUsd, 'Max per order');
  const daily = amount(input.maxDailyUsd, 'Max per day');
  if ('error' in order) errors.maxOrderUsd = order.error;
  if ('error' in daily) errors.maxDailyUsd = daily.error;
  if ('value' in order && 'value' in daily && order.value > daily.value) {
    errors.maxOrderUsd = 'Max per order cannot exceed the max daily total';
  }

  if (Object.keys(errors).length > 0 || !('value' in order) || !('value' in daily)) {
    return { ok: false, errors };
  }
  return { ok: true, value: { symbols, maxOrderUsd: order.value, maxDailyUsd: daily.value } };
}
