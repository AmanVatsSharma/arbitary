'use client';

import { memo } from 'react';
import type { LatencyHistoryPoint, LatencySummary } from '@arb-monitor/shared-types';
import { fmtMs } from '../lib/format';
import { EXCHANGE_META } from './exchange-meta';
import { Sparkline } from './Sparkline';
import styles from './ui.module.css';

interface Props {
  summary: LatencySummary | undefined;
  history: LatencyHistoryPoint[] | undefined;
  isFastest: boolean;
}

function LatencyCardBase({ summary, history, isFastest }: Props) {
  const meta = summary
    ? EXCHANGE_META[summary.exchange]
    : undefined;
  const valueClass =
    summary?.status === 'down'
      ? styles.latValueDown
      : summary?.status === 'degraded'
        ? styles.latValueDegraded
        : styles.latValueHealthy;

  return (
    <div
      className={styles.latCard}
      style={{ '--ex-color': meta?.color ?? 'var(--accent)' } as React.CSSProperties}
    >
      {isFastest && summary?.status === 'healthy' && (
        <span className={styles.fastestBadge}>FASTEST</span>
      )}
      <div className={styles.latHead}>
        <span className={styles.latName}>
          <span className={styles.latDot} />
          {meta?.label ?? summary?.exchange ?? '—'}
        </span>
        <span
          className={`${styles.pill} ${
            summary?.status === 'healthy'
              ? styles.pillLive
              : summary?.status === 'degraded'
                ? styles.pillWarn
                : styles.pillDown
          }`}
        >
          {summary?.status ?? '…'}
        </span>
      </div>
      <div className={`${styles.latValue} ${valueClass}`}>
        {summary ? fmtMs(summary.currentLatencyMs) : '—'}
      </div>
      <div className={styles.latSpark}>
        <Sparkline
          points={(history ?? []).map((p) => ({ t: p.t, v: p.ms }))}
          color={meta?.color ?? 'var(--accent)'}
        />
      </div>
      <div className={styles.latStats}>
        <span>
          p50 <b>{summary ? fmtMs(summary.p50LatencyMs ?? 0) : '—'}</b>
        </span>
        <span>
          p95 <b>{summary ? fmtMs(summary.p95LatencyMs ?? 0) : '—'}</b>
        </span>
        <span>
          up <b>{summary ? `${summary.uptimePct.toFixed(0)}%` : '—'}</b>
        </span>
      </div>
    </div>
  );
}

export const LatencyCard = memo(LatencyCardBase);
