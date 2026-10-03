'use client';

import { memo, useMemo } from 'react';
import { useDashboardState } from '../lib/stream-store';
import { fmtMs, fmtNum, fmtPct, fmtPrice } from '../lib/format';
import { Sparkline } from './Sparkline';
import { EXCHANGE_META } from './exchange-meta';
import styles from './BestOpportunity.module.css';

const fmtUSDShort = (v: number) => {
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `$${(v / 1_000).toFixed(2)}k`;
  return `$${v.toFixed(2)}`;
};

/** Live chart of the session's best net % across all routes. */
function NetPctChartBase() {
  const series = useDashboardState((s) => s.series);
  const baseSymbol = useDashboardState((s) => s.arbBaseSymbol);

  const stats = useMemo(() => {
    if (series.length === 0) return null;
    const values = series.map((s) => s.v);
    return {
      last: values[values.length - 1],
      peak: Math.max(...values),
      trough: Math.min(...values),
    };
  }, [series]);

  const last = stats?.last;
  const up = last !== undefined && last > 0;

  return (
    <section className={styles.panel} aria-label="Best net percent chart">
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>
          Best Net % · {baseSymbol ?? 'BTC/USDT'} · Session
        </span>
        {stats && (
          <span className={`${styles.pill} ${up ? styles.pillLive : styles.pillIdle}`}>
            {fmtPct(stats.last)}
          </span>
        )}
      </div>
      <div className={styles.sparkWrap}>
        <Sparkline
          points={series.map((s) => ({ t: s.t, v: s.v }))}
          width={640}
          height={90}
          color={up ? 'var(--green)' : 'var(--accent)'}
          zeroLine
        />
        {stats ? (
          <div className={styles.chartStats}>
            <span>
              peak <b className={styles.cellGood}>{fmtPct(stats.peak)}</b>
            </span>
            <span>
              low <b className={styles.cellBad}>{fmtPct(stats.trough)}</b>
            </span>
            <span>
              scans <b>{series.length}</b>
            </span>
          </div>
        ) : (
          <div className={styles.faint} style={{ textAlign: 'center', padding: 8 }}>
            Collecting scans…
          </div>
        )}
      </div>
    </section>
  );
}

export const NetPctChart = memo(NetPctChartBase);
