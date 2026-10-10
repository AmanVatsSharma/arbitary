import type { ChartCandle, ChartInterval } from '@arb-monitor/shared-types';
import { fmtCompact } from '../../lib/chart/axis-format';
import type { IndicatorSet } from '../../lib/chart/frame';
import type { IndicatorKey } from '../../lib/chart/prefs';
import { fmtInstrumentPrice } from '../../lib/instruments';
import styles from './chart.module.css';

export interface ChartLegendProps {
  symbol: string;
  venue: string;
  interval: ChartInterval;
  /** The candle under the pointer, or the newest one when the pointer is elsewhere. */
  candle: ChartCandle | null;
  /** The close before it, for the change. */
  previousClose: number | null;
  /** The bar the values below belong to. */
  index: number;
  set: IndicatorSet;
  enabled: readonly IndicatorKey[];
  stale: boolean;
  error: string | null;
}

const val = (series: ArrayLike<number> | undefined, i: number): string | null => {
  const v = series?.[i];
  return v !== undefined && Number.isFinite(v) ? fmtInstrumentPrice(v) : null;
};

/** The numbers of the candle in view, written over the chart: O H L C, the change, volume and each indicator's value. */
export function ChartLegend({ symbol, venue, interval, candle, previousClose, index, set, enabled, stale, error }: ChartLegendProps) {
  const dir = candle && candle.c >= candle.o ? styles.up : styles.down;
  const change = candle && previousClose !== null && previousClose > 0 ? ((candle.c - previousClose) / previousClose) * 100 : null;
  const lines: Array<{ label: string; slot: number; value: string | null }> = [
    { label: 'SMA 20', slot: 0, value: enabled.includes('sma20') ? val(set.sma20, index) : null },
    { label: 'SMA 50', slot: 1, value: enabled.includes('sma50') ? val(set.sma50, index) : null },
    { label: 'EMA 21', slot: 2, value: enabled.includes('ema21') ? val(set.ema21, index) : null },
    { label: 'EMA 200', slot: 3, value: enabled.includes('ema200') ? val(set.ema200, index) : null },
    { label: 'BB mid', slot: 4, value: enabled.includes('bb') ? val(set.bb?.mid, index) : null },
    { label: 'VWAP', slot: 5, value: enabled.includes('vwap') ? val(set.vwap, index) : null },
  ];
  return (
    <div className={styles.legend}>
      <div className={styles.legendLine}>
        <span className={styles.legendSymbol}>{symbol}</span>
        <span className={styles.legendDim}>
          {interval} · {venue}
        </span>
        {stale && <span className={styles.stale}>delayed</span>}
        {error && !stale && <span className={styles.stale}>{error}</span>}
      </div>
      {candle && (
        <div className={`${styles.legendLine} num`}>
          <span>
            <span className={styles.legendKey}>O</span>
            <span className={dir}>{fmtInstrumentPrice(candle.o)}</span>
          </span>
          <span>
            <span className={styles.legendKey}>H</span>
            <span className={dir}>{fmtInstrumentPrice(candle.h)}</span>
          </span>
          <span>
            <span className={styles.legendKey}>L</span>
            <span className={dir}>{fmtInstrumentPrice(candle.l)}</span>
          </span>
          <span>
            <span className={styles.legendKey}>C</span>
            <span className={dir}>{fmtInstrumentPrice(candle.c)}</span>
          </span>
          {change !== null && <span className={change >= 0 ? styles.up : styles.down}>{`${change >= 0 ? '+' : ''}${change.toFixed(2)}%`}</span>}
          <span>
            <span className={styles.legendKey}>Vol</span>
            {fmtCompact(candle.v)}
          </span>
        </div>
      )}
      {lines.some((l) => l.value !== null) && (
        <div className={`${styles.legendLine} num`}>
          {lines
            .filter((l) => l.value !== null)
            .map((l) => (
              <span key={l.label} style={{ color: `var(--chart-${l.slot + 1})` }}>
                {l.label} {l.value}
              </span>
            ))}
        </div>
      )}
    </div>
  );
}
