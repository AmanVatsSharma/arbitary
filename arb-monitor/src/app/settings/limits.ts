export interface OrderLimits {
  /** Symbols that are always allowed. With `allowAnySymbol` off, the only ones. */
  symbols: string[];
  maxOrderUsd: number;
  maxDailyUsd: number;
  /** Any USDT symbol the exchange lists may be traded, not just `symbols`. */
  allowAnySymbol: boolean;
  /** A market order is refused when the bid-ask gap is wider than this many basis points. */
  maxSpreadBps: number;
  /** A market order is refused when the symbol traded less than this many USD in 24 hours (0 switches the floor off). */
  minVolume24hUsd: number;
}

export const DEFAULT_MAX_SPREAD_BPS = 50;
export const DEFAULT_MIN_VOLUME_24H_USD = 250_000;

export const DEFAULT_LIMITS: OrderLimits = {
  symbols: ['BTCUSDT'],
  maxOrderUsd: 250,
  maxDailyUsd: 1000,
  allowAnySymbol: true,
  maxSpreadBps: DEFAULT_MAX_SPREAD_BPS,
  minVolume24hUsd: DEFAULT_MIN_VOLUME_24H_USD,
};

export class LimitsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LimitsValidationError';
  }
}

const SYMBOL_RE = /^[A-Z0-9]{2,15}USDT$/;
const MAX_USD = 10_000_000;
const MAX_SYMBOLS = 20;
const MAX_SPREAD_BPS = 1000;
const MAX_VOLUME_FLOOR_USD = 1_000_000_000;

function usd(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new LimitsValidationError(`${label} must be a positive number`);
  }
  if (value > MAX_USD) {
    throw new LimitsValidationError(`${label} cannot exceed $${MAX_USD.toLocaleString('en-US')}`);
  }
  return value;
}

/** A number in [min, max]; `undefined` (a field the stored row predates) takes the default. */
function bounded(value: unknown, label: string, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new LimitsValidationError(`${label} must be a number from ${min} to ${max.toLocaleString('en-US')}`);
  }
  return value;
}

/**
 * Validates untrusted input and returns normalised limits. Throws LimitsValidationError.
 *
 * A row saved before `allowAnySymbol` existed was an explicit allowlist, so it stays one (false): the new
 * permissive default belongs to a database with no row at all (DEFAULT_LIMITS), never to an old choice.
 */
export function parseLimits(input: unknown): OrderLimits {
  if (typeof input !== 'object' || input === null) {
    throw new LimitsValidationError('Limits must be an object');
  }
  const raw = input as Record<string, unknown>;

  if (raw.allowAnySymbol !== undefined && typeof raw.allowAnySymbol !== 'boolean') {
    throw new LimitsValidationError('allowAnySymbol must be true or false');
  }
  const allowAnySymbol = raw.allowAnySymbol === true;

  const rawSymbols = raw.symbols === undefined && allowAnySymbol ? [] : raw.symbols;
  if (!Array.isArray(rawSymbols) || (rawSymbols.length === 0 && !allowAnySymbol)) {
    throw new LimitsValidationError('At least one symbol is required');
  }
  if (rawSymbols.length > MAX_SYMBOLS) {
    throw new LimitsValidationError(`At most ${MAX_SYMBOLS} symbols are allowed`);
  }
  const symbols = [
    ...new Set(
      rawSymbols.map((s) => {
        if (typeof s !== 'string') throw new LimitsValidationError('Symbols must be strings');
        const symbol = s.trim().toUpperCase();
        if (!SYMBOL_RE.test(symbol)) {
          throw new LimitsValidationError(`"${s}" is not a valid USDT-quoted symbol (example: BTCUSDT)`);
        }
        return symbol;
      }),
    ),
  ];
  const maxOrderUsd = usd(raw.maxOrderUsd, 'Max order size');
  const maxDailyUsd = usd(raw.maxDailyUsd, 'Max daily total');
  if (maxOrderUsd > maxDailyUsd) {
    throw new LimitsValidationError('Max order size cannot exceed the max daily total');
  }
  const maxSpreadBps = bounded(raw.maxSpreadBps, 'Max spread (bps)', 1, MAX_SPREAD_BPS, DEFAULT_MAX_SPREAD_BPS);
  const minVolume24hUsd = bounded(raw.minVolume24hUsd, 'Min 24h volume (USD)', 0, MAX_VOLUME_FLOOR_USD, DEFAULT_MIN_VOLUME_24H_USD);
  return { symbols, maxOrderUsd, maxDailyUsd, allowAnySymbol, maxSpreadBps, minVolume24hUsd };
}
