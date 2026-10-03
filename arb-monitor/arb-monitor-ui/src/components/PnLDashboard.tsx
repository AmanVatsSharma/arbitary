'use client';

import { memo } from 'react';
import { useTradingState } from '../lib/trading-store';
import { usePnL, useTradeReport, useSpreadReport } from '../hooks/useTrading';
import styles from './ui.module.css';

const fmtUSDShort = (v: number) => {
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `$${(v / 1_000).toFixed(2)}k`;
  return `$${v.toFixed(2)}`;
};

function PnLDashboardBase() {
  usePnL();
  useTradeReport();
  useSpreadReport();

  const summary = useTradingState((s) => s.pnlSummary);
  const session = useTradingState((s) => s.sessionStats);
  const report = useTradingState((s) => s.tradeReport);
  const spread = useTradingState((s) => s.spreadReport);

  if (!summary && !session) {
    return (
      <div className={styles.panel} style={{ padding: 20, textAlign: 'center' }}>
        <span className={styles.muted}>Loading portfolio data…</span>
      </div>
    );
  }

  const netPnl = (summary as any)?.netPnl ?? session?.netPnl ?? 0;
  const winRate = (summary as any)?.winRate ?? 0;
  const totalTrades = summary?.totalTrades ?? 0;
  const bestEdge = (spread as any)?.maxNetPct ?? 0;

  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Portfolio &amp; PnL</span>
        {(summary as any)?.sessionStart && (
          <span className={styles.muted} style={{ fontSize: 11 }}>
            {new Date((summary as any).sessionStart).toLocaleTimeString('en-US', { hour12: false })} UTC
          </span>
        )}
      </div>

      <div className={styles.kpiGrid}>
        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>Net PnL</div>
          <div
            className={`${styles.kpiValue} ${
              netPnl >= 0 ? styles.kpiGood : styles.kpiBad
            }`}
          >
            {fmtUSDShort(netPnl)}
          </div>
          <div className={styles.kpiSub}>
            {netPnl >= 0 ? '+' : ''}{(netPnl / 100_000 * 100).toFixed(3)}%
            of starting
          </div>
        </div>

        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>Session PnL</div>
          <div className={styles.kpiValue}>
            {session ? fmtUSDShort(session.netPnl) : '—'}
          </div>
          <div className={styles.kpiSub}>
            {session?.trades ?? 0} trades
          </div>
        </div>

        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>Win Rate</div>
          <div
            className={`${styles.kpiValue} ${
              (winRate * 100) >= 50 ? styles.kpiGood : styles.kpiWarn
            }`}
          >
            {(winRate * 100).toFixed(1)}%
          </div>
          <div className={styles.kpiSub}>{totalTrades} trades this session</div>
        </div>

        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>Session Peak Edge</div>
          <div
            className={`${styles.kpiValue} ${
              bestEdge > 0 ? styles.kpiGood : ''
            }`}
          >
            {bestEdge > 0 ? `+${bestEdge.toFixed(3)}%` : '—'}
          </div>
          <div className={styles.kpiSub}>best cross-exchange net</div>
        </div>
      </div>

      {/* Summary row */}
      {summary && (
        <div className={styles.drawdownRow}>
          <span className={styles.muted}>Net PnL:</span>
          <span className={styles.mono}>{fmtUSDShort((summary as any).netPnl)}</span>
          <span className={styles.muted}>·</span>
          <span className={styles.muted}>Win rate:</span>
          <span
            className={
              styles.mono +
              ' ' +
              ((summary as any).winRate >= 0.5 ? styles.cellGood : styles.cellBad)
            }
          >
            {((summary as any).winRate * 100).toFixed(1)}%
          </span>
        </div>
      )}

      {/* Spread report summary */}
      {spread && (
        <div className={styles.drawdownRow}>
          <span className={styles.muted}>Routes scanned:</span>
          <span className={styles.mono}>{(spread as any).totalRoutes ?? 0}</span>
          <span className={styles.muted}>·</span>
          <span className={styles.muted}>Positive:</span>
          <span className={`${styles.mono} ${(spread as any).positiveCount > 0 ? styles.cellGood : styles.cellBad}`}>
            {(spread as any).positiveCount ?? 0}
          </span>
        </div>
      )}
    </div>
  );
}

export const PnLDashboard = memo(PnLDashboardBase);
