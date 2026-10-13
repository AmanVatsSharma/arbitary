import type { ExchangeType, ScannerSettings, TraderSettings } from '@arb-monitor/shared-types';

/** Standard taker fees, in basis points: what a regular account pays on a market order. */
export const STANDARD_FEES: Record<ExchangeType, number> = { binance: 10, okx: 10, kucoin: 10, mexc: 5, bitget: 10 };

export const ALL_EXCHANGES: ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc', 'bitget'];

/** Symbols typed in a box: split on commas, spaces, semicolons and new lines; upper-cased, no blanks, no repeats. */
export const parseSymbolList = (text: string): string[] => [...new Set(text.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];

export interface TraderForm {
  minNetBps: string;
  minProfitUsd: string;
  maxNotionalUsd: string;
  maxTradesPerHour: string;
  maxDailyLossUsd: string;
  cooldownSec: string;
  allowedExchanges: ExchangeType[];
  allowSymbols: string;
  blockSymbols: string;
}

export interface ScannerForm {
  feeBps: Record<ExchangeType, string>;
  minVolumeUsd: string;
  maxGrossBps: string;
  maxSpreadBps: string;
}

export type FormResult<T> = { ok: true; update: T } | { ok: false; errors: Record<string, string> };

const NUMERIC_TRADER = ['minNetBps', 'minProfitUsd', 'maxNotionalUsd', 'maxTradesPerHour', 'maxDailyLossUsd', 'cooldownSec'] as const;

export const traderToForm = (t: TraderSettings): TraderForm => ({
  minNetBps: String(t.minNetBps),
  minProfitUsd: String(t.minProfitUsd),
  maxNotionalUsd: String(t.maxNotionalUsd),
  maxTradesPerHour: String(t.maxTradesPerHour),
  maxDailyLossUsd: String(t.maxDailyLossUsd),
  cooldownSec: String(t.cooldownSec),
  allowedExchanges: [...t.allowedExchanges],
  allowSymbols: t.allowSymbols.join('\n'),
  blockSymbols: t.blockSymbols.join('\n'),
});

/** The text of a number field as a number: NaN for a blank or anything that is not one. */
const num = (text: string): number => (text.trim() === '' ? NaN : Number(text));

export function traderFromForm(f: TraderForm): FormResult<TraderSettings> {
  const errors: Record<string, string> = {};
  const out: Partial<TraderSettings> = {};
  for (const k of NUMERIC_TRADER) {
    const n = num(f[k]);
    if (!Number.isFinite(n)) errors[k] = 'Enter a number.';
    else out[k] = n;
  }
  if (f.allowedExchanges.length < 2) errors.allowedExchanges = 'Pick at least two exchanges: an arbitrage buys on one and sells on another.';
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, update: { ...(out as TraderSettings), allowedExchanges: [...f.allowedExchanges], allowSymbols: parseSymbolList(f.allowSymbols), blockSymbols: parseSymbolList(f.blockSymbols) } };
}

export const scannerToForm = (s: ScannerSettings): ScannerForm => ({
  feeBps: {
    binance: String(s.feeBps.binance),
    okx: String(s.feeBps.okx),
    kucoin: String(s.feeBps.kucoin),
    mexc: String(s.feeBps.mexc),
    bitget: String(s.feeBps.bitget ?? STANDARD_FEES.bitget),
  },
  minVolumeUsd: String(s.minVolumeUsd),
  maxGrossBps: String(s.maxGrossBps),
  maxSpreadBps: String(s.maxSpreadBps),
});

export function scannerFromForm(f: ScannerForm): FormResult<ScannerSettings> {
  const errors: Record<string, string> = {};
  const feeBps = {} as Record<ExchangeType, number>;
  for (const ex of ALL_EXCHANGES) {
    const n = num(f.feeBps[ex]);
    if (!Number.isFinite(n)) errors[`fee.${ex}`] = 'Enter a number.';
    else feeBps[ex] = n;
  }
  const minVolumeUsd = num(f.minVolumeUsd);
  const maxGrossBps = num(f.maxGrossBps);
  const maxSpreadBps = num(f.maxSpreadBps);
  if (!Number.isFinite(minVolumeUsd)) errors.minVolumeUsd = 'Enter a number.';
  if (!Number.isFinite(maxGrossBps)) errors.maxGrossBps = 'Enter a number.';
  if (!Number.isFinite(maxSpreadBps)) errors.maxSpreadBps = 'Enter a number.';
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, update: { feeBps, minVolumeUsd, maxGrossBps, maxSpreadBps } };
}
