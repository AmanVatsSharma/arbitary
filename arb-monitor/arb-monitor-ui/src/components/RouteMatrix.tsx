'use client';

import { memo, useMemo } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { useDashboardState } from '../lib/stream-store';
import { fmtPct } from '../lib/format';
import { EXCHANGE_META, EXCHANGE_ORDER } from './exchange-meta';
import styles from './RouteMatrix.module.css';

function cellClass(netPct: number): string {
  if (netPct > 0.05) return styles.matrixStrong;
  if (netPct > 0) return styles.matrixPositive;
  if (netPct > -0.15) return styles.matrixNeutral;
  return styles.matrixNegative;
}

/** Heatmap: rows = buy venue, columns = sell venue, cell = net % after fees. */
function RouteMatrixBase() {
  const opportunities = useDashboardState((s) => s.opportunities);

  const byRoute = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of opportunities) {
      m.set(`${o.buyExchange}>${o.sellExchange}`, o.netPct);
    }
    return m;
  }, [opportunities]);

  const liveVenues = useMemo(() => {
    const seen = new Set<ExchangeType>();
    for (const o of opportunities) {
      seen.add(o.buyExchange);
      seen.add(o.sellExchange);
    }
    return EXCHANGE_ORDER.filter((v) => seen.has(v));
  }, [opportunities]);

  return (
    <section className={styles.panel} aria-label="Route matrix">
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Route Matrix · Net %</span>
        <span className={styles.faint}>buy ↓ / sell →</span>
      </div>
      <div className={styles.tableWrap}>
        <table className={`${styles.table} ${styles.matrixTable}`}>
          <thead>
            <tr>
              <th className={styles.matrixCorner}>BUY ↓ / SELL →</th>
              {liveVenues.map((v) => (
                <th key={v} style={{ color: EXCHANGE_META[v].color }}>
                  {EXCHANGE_META[v].label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {liveVenues.map((buy) => (
              <tr key={buy}>
                <th style={{ color: EXCHANGE_META[buy].color }}>
                  {EXCHANGE_META[buy].label}
                </th>
                {liveVenues.map((sell) => {
                  const net = byRoute.get(`${buy}>${sell}`);
                  return (
                    <td
                      key={sell}
                      className={`${styles.matrixCell} ${net !== undefined ? cellClass(net) : ''}`}
                      title={
                        net !== undefined
                          ? `Buy ${EXCHANGE_META[buy].label} → sell ${EXCHANGE_META[sell].label}: ${fmtPct(net)} net`
                          : 'No fresh quotes'
                      }
                    >
                      {net !== undefined ? fmtPct(net) : '—'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export const RouteMatrix = memo(RouteMatrixBase);
