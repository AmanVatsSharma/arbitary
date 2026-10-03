export interface OrderLimits {
  symbols: string[];
  maxOrderUsd: number;
  maxDailyUsd: number;
}

export const DEFAULT_LIMITS: OrderLimits = {
  symbols: ['BTCUSDT'],
  maxOrderUsd: 250,
  maxDailyUsd: 1000,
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

function usd(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new LimitsValidationError(`${label} must be a positive number`);
  }
  if (value > MAX_USD) {
    throw new LimitsValidationError(`${label} cannot exceed $${MAX_USD.toLocaleString('en-US')}`);
  }
  return value;
}

/** Validates untrusted input and returns normalised limits. Throws LimitsValidationError. */
export function parseLimits(input: unknown): OrderLimits {
  if (typeof input !== 'object' || input === null) {
    throw new LimitsValidationError('Limits must be an object');
  }
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.symbols) || raw.symbols.length === 0) {
    throw new LimitsValidationError('At least one symbol is required');
  }
  if (raw.symbols.length > MAX_SYMBOLS) {
    throw new LimitsValidationError(`At most ${MAX_SYMBOLS} symbols are allowed`);
  }
  const symbols = [
    ...new Set(
      raw.symbols.map((s) => {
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
  return { symbols, maxOrderUsd, maxDailyUsd };
}
