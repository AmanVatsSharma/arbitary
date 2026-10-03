'use client';

import { memo } from 'react';
import type { LatencySummary } from '@arb-monitor/shared-types';
import { useDashboardState } from '../lib/stream-store';
import { agoLabel, fmtMs } from '../lib/format';
import { EXCHANGE_META, EXCHANGE_ORDER } from './exchange-meta';
import styles from './ui.module.css';

function statusPill(status: string): string {
  if (status === 'healthy') return styles.pillLive;
  if (status === 'degraded') return styles.pillWarn;
  return styles.pillDown;
}

function SummaryTableBase() {
  const summary = useDashboardState((s) => s.latencySummary);

  const byExchange = new Map(summary.map((s) => [s.exchange, s]));

  return (
    <section className={styles.panel} aria-label="Latency summary">
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Exchange Latency Summary</span>
        <span className={styles.faint}>rolling window, last 500 probes</span>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Exchange</th>
              <th>Current</th>
              <th>Avg</th>
              <th>p50</th>
              <th>p95</th>
              <th>Min</th>
              <th>Max</th>
              <th>Jitter</th>
              <th>Uptime</th>
              <th>Samples</th>
              <th>Status</th>
              <th>Last Checked</th>
            </tr>
          </thead>
          <tbody>
            {summary.length === 0 ? (
              <tr>
                <td colSpan={12} className={styles.faint} style={{ textAlign: 'center' }}>
                  Waiting for first probe cycle…
                </td>
              </tr>
            ) : (
              EXCHANGE_ORDER.map((key) => {
                const s = byExchange.get(key) as LatencySummary | undefined;
                if (!s) return null;
                const meta = EXCHANGE_META[key];
                return (
                  <tr key={key}>
                    <td>
                      <span className={styles.exCell}>
                        <span
                          className={styles.exSwatch}
                          style={{ background: meta.color }}
                        />
                        {meta.label}
                      </span>
                    </td>
                    <td>{fmtMs(s.currentLatencyMs)}</td>
                    <td>{fmtMs(s.avgLatencyMs)}</td>
                    <td>{fmtMs(s.p50LatencyMs)}</td>
                    <td>{fmtMs(s.p95LatencyMs)}</td>
                    <td>{fmtMs(s.minLatencyMs)}</td>
                    <td>{fmtMs(s.maxLatencyMs)}</td>
                    <td>{fmtMs(s.jitterMs)}</td>
                    <td>{s.uptimePct.toFixed(1)}%</td>
                    <td>{s.samples}</td>
                    <td>
                      <span className={`${styles.pill} ${statusPill(s.status)}`}>
                        {s.status}
                      </span>
                    </td>
                    <td className={styles.faint}>
                      {agoLabel(Date.parse(s.lastChecked))}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export const SummaryTable = memo(SummaryTableBase);
