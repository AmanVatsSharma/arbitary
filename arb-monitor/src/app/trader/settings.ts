import type { ArbitrageSettings, ExchangeType, ScannerSettings, TraderMode, TraderSettings } from '@arb-monitor/shared-types';
import { appConfig } from '../config';

export const LIVE_CONFIRMATION = 'TRADE LIVE';

const EXCHANGES: readonly ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc', 'bitget'];
const SYMBOL = /^[A-Z0-9]{2,15}USDT$/;
const MAX_SYMBOLS = 200;

export type Parsed<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export function defaultSettings(): ArbitrageSettings {
  return {
    mode: 'off',
    scanner: {
      feeBps: { ...appConfig.takerFeeBps },
      minVolumeUsd: 250_000,
      maxGrossBps: 300,
      maxSpreadBps: 50,
    },
    trader: {
      minNetBps: 8,
      minProfitUsd: 0.05,
      maxNotionalUsd: 100,
      maxTradesPerHour: 20,
      maxDailyLossUsd: 5,
      cooldownSec: 60,
      allowedExchanges: [...EXCHANGES],
      allowSymbols: [],
      blockSymbols: [],
    },
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Applies a partial update to the settings, validating every field it touches. The mode is never changed here: it has
 * its own request (`parseModeRequest`), so a settings form can never switch the trader on. Pure.
 */
export function parseSettingsUpdate(input: unknown, current: ArbitrageSettings): Parsed<ArbitrageSettings> {
  if (!isRecord(input)) return { ok: false, errors: ['The settings must be an object.'] };
  const errors: string[] = [];
  const next: ArbitrageSettings = JSON.parse(JSON.stringify(current));

  const number = (path: string, v: unknown, min: number, max: number, int = false): number | undefined => {
    if (v === undefined) return undefined;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${path} must be a number.`);
      return undefined;
    }
    if (v < min || v > max || (int && !Number.isInteger(v))) {
      errors.push(`${path} must be ${int ? 'a whole number ' : ''}between ${min} and ${max}.`);
      return undefined;
    }
    return v;
  };

  if (input.scanner !== undefined) {
    if (!isRecord(input.scanner)) errors.push('scanner must be an object.');
    else {
      const sc = input.scanner;
      const target: ScannerSettings = next.scanner;
      if (sc.feeBps !== undefined) {
        if (!isRecord(sc.feeBps)) errors.push('scanner.feeBps must be an object.');
        else {
          for (const [ex, v] of Object.entries(sc.feeBps)) {
            if (!EXCHANGES.includes(ex as ExchangeType)) errors.push(`scanner.feeBps: unknown exchange "${ex}".`);
            else {
              const n = number(`scanner.feeBps.${ex}`, v, 0, 100);
              if (n !== undefined) target.feeBps[ex as ExchangeType] = n;
            }
          }
        }
      }
      target.minVolumeUsd = number('scanner.minVolumeUsd', sc.minVolumeUsd, 0, 1e9) ?? target.minVolumeUsd;
      target.maxGrossBps = number('scanner.maxGrossBps', sc.maxGrossBps, 10, 10_000) ?? target.maxGrossBps;
      target.maxSpreadBps = number('scanner.maxSpreadBps', sc.maxSpreadBps, 1, 1000) ?? target.maxSpreadBps;
    }
  }

  if (input.trader !== undefined) {
    if (!isRecord(input.trader)) errors.push('trader must be an object.');
    else {
      const tr = input.trader;
      const target: TraderSettings = next.trader;
      target.minNetBps = number('trader.minNetBps', tr.minNetBps, 0, 1000) ?? target.minNetBps;
      target.minProfitUsd = number('trader.minProfitUsd', tr.minProfitUsd, 0, 1000) ?? target.minProfitUsd;
      target.maxNotionalUsd = number('trader.maxNotionalUsd', tr.maxNotionalUsd, 1, 10_000) ?? target.maxNotionalUsd;
      target.maxTradesPerHour = number('trader.maxTradesPerHour', tr.maxTradesPerHour, 1, 600, true) ?? target.maxTradesPerHour;
      target.maxDailyLossUsd = number('trader.maxDailyLossUsd', tr.maxDailyLossUsd, 0.1, 10_000) ?? target.maxDailyLossUsd;
      target.cooldownSec = number('trader.cooldownSec', tr.cooldownSec, 0, 3600) ?? target.cooldownSec;

      if (tr.allowedExchanges !== undefined) {
        if (!Array.isArray(tr.allowedExchanges) || tr.allowedExchanges.some((e) => !EXCHANGES.includes(e as ExchangeType))) {
          errors.push(`trader.allowedExchanges must be a list of ${EXCHANGES.join(', ')}.`);
        } else {
          const list = [...new Set(tr.allowedExchanges as ExchangeType[])];
          if (list.length < 2) errors.push('trader.allowedExchanges needs at least two exchanges: an arbitrage buys on one and sells on another.');
          else target.allowedExchanges = list;
        }
      }
      for (const key of ['allowSymbols', 'blockSymbols'] as const) {
        const v = tr[key];
        if (v === undefined) continue;
        if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) {
          errors.push(`trader.${key} must be a list of symbols such as XDPUSDT.`);
          continue;
        }
        const cleaned = [...new Set((v as string[]).map((s) => s.trim().toUpperCase()))];
        if (cleaned.some((s) => !SYMBOL.test(s))) errors.push(`trader.${key} may only hold USDT symbols such as XDPUSDT.`);
        else if (cleaned.length > MAX_SYMBOLS) errors.push(`trader.${key} may hold at most ${MAX_SYMBOLS} symbols.`);
        else target[key] = cleaned.sort();
      }
    }
  }

  if (next.trader.minNetBps === 0 && next.trader.minProfitUsd === 0) {
    errors.push('Set at least one of trader.minNetBps and trader.minProfitUsd above zero: trading every gap, however small, loses money to the fees.');
  }
  return errors.length === 0 ? { ok: true, value: next } : { ok: false, errors };
}

/** The request that switches the trader mode. Live needs the exact words typed. */
export function parseModeRequest(body: unknown): Parsed<TraderMode> {
  if (!isRecord(body)) return { ok: false, errors: ['Send {"mode": "off" | "dry_run" | "live"}.'] };
  const mode = body.mode;
  if (mode !== 'off' && mode !== 'dry_run' && mode !== 'live') return { ok: false, errors: ['mode must be off, dry_run or live.'] };
  if (mode === 'live' && body.confirm !== LIVE_CONFIRMATION) {
    return { ok: false, errors: [`Live trading sends real orders. Type ${LIVE_CONFIRMATION} to confirm.`] };
  }
  return { ok: true, value: mode };
}

/**
 * What is read back from the database. A value that is not valid is replaced by the defaults as a whole (a corrupt row
 * must never loosen a limit), and live is never resumed: it comes back off, and has to be switched on again.
 */
export function restoreSettings(raw: unknown): ArbitrageSettings {
  const defaults = defaultSettings();
  if (!isRecord(raw)) return defaults;
  const parsed = parseSettingsUpdate(raw, defaults);
  if (parsed.ok === false) return defaults;
  return { ...parsed.value, mode: raw.mode === 'dry_run' ? 'dry_run' : 'off' };
}
