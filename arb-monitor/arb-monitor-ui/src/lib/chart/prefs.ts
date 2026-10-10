import type { ChartInterval } from '@arb-monitor/shared-types';

/*
 * What the user has chosen for the chart (timeframe, style, scale, indicators), kept in the browser. Reading it never
 * throws: anything unexpected falls back to the default for that one setting.
 */

// Defined here, not imported as a value from the shared-types package: this file runs under jest, where that package
// cannot be resolved at runtime. The `satisfies` keeps it in step with the shared type.
export const INTERVALS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'] as const satisfies readonly ChartInterval[];
/** Length of each timeframe in ms (the backend has its own copy for the exchanges' request windows). */
export const INTERVAL_MS: Record<ChartInterval, number> = {
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000, '1w': 604_800_000,
};
export const CHART_TYPES = ['candles', 'heikin', 'bars', 'line', 'area'] as const;
export const ALL_INDICATORS = ['volume', 'sma20', 'sma50', 'ema21', 'ema200', 'bb', 'vwap', 'rsi', 'macd'] as const;

export type ChartType = (typeof CHART_TYPES)[number];
export type IndicatorKey = (typeof ALL_INDICATORS)[number];

export interface ChartPrefs {
  interval: ChartInterval;
  type: ChartType;
  log: boolean;
  indicators: IndicatorKey[];
}

export const PREFS_STORAGE_KEY = 'arb.chart.prefs.v1';

export const defaultPrefs = (): ChartPrefs => ({ interval: '15m', type: 'candles', log: false, indicators: ['volume'] });

export function toggleIndicator(p: ChartPrefs, key: IndicatorKey): ChartPrefs {
  return { ...p, indicators: p.indicators.includes(key) ? p.indicators.filter((k) => k !== key) : [...p.indicators, key] };
}

export const serializePrefs = (p: ChartPrefs): string => JSON.stringify(p);

export function parsePrefs(raw: string | null): ChartPrefs {
  const out = defaultPrefs();
  if (!raw) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return out;
  const p = parsed as Record<string, unknown>;
  if ((INTERVALS as readonly unknown[]).includes(p.interval)) out.interval = p.interval as ChartInterval;
  if ((CHART_TYPES as readonly unknown[]).includes(p.type)) out.type = p.type as ChartType;
  if (typeof p.log === 'boolean') out.log = p.log;
  if (Array.isArray(p.indicators)) {
    const seen: IndicatorKey[] = [];
    for (const k of p.indicators) if ((ALL_INDICATORS as readonly unknown[]).includes(k) && !seen.includes(k as IndicatorKey)) seen.push(k as IndicatorKey);
    out.indicators = seen;
  }
  return out;
}
