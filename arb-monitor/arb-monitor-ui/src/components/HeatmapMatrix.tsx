'use client';

import { memo, useMemo } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { useDashboardState } from '../lib/stream-store';
import { EXCHANGE_META, EXCHANGE_ORDER } from './exchange-meta';
import styles from './HeatmapMatrix.module.css';

function fmt(n: number | undefined) {
  if (typeof n !== 'number' || !isFinite(n)) return '--';
  return (n >= 0 ? '+' : '') + n.toFixed(3) + '%';
}

function HeatmapCell({
  netPct,
  stale,
}: {
  netPct: number | undefined;
  stale: boolean;
}) {
  const safe = netPct ?? 0;
  let bg = 'var(--bg)';
  if (!stale) {
    if (safe > 0.15) bg = 'var(--green-dim)';
    else if (safe > 0.05) bg = 'var(--green)';
    else if (safe > 0) bg = 'var(--amber-dim)';
    else if (safe === 0) bg = 'var(--bg)';
    else bg = 'var(--red-dim)';
  }
  return (
    <div className={styles.cell} style={{ background: bg }}>
      <span className={styles.cellLabel}>{fmt(netPct)}</span>
    </div>
  );
}

function HeatmapMatrixBase() {
  const opportunities = useDashboardState((s) => s.opportunities);
  const quotes = useDashboardState((s) => s.quotes);

  // Mark exchange as stale if its quote is older than 6s
  const staleExchanges = useMemo(() => {
    const now = Date.now();
    const stale = new Set<string>(EXCHANGE_ORDER as string[]);
    for (const q of quotes) {
      if (q.receivedAt && now - q.receivedAt < 6000) stale.delete(q.exchange as string);
    }
    return stale;
  }, [quotes]);

  // Build matrix rows: buy on X → sell on Y → best net %
  const rows = useMemo(() => {
    return EXCHANGE_ORDER.map((buyEx) => {
      const col: Record<string, { netPct: number; stale: boolean }> = {};
      for (const sellEx of EXCHANGE_ORDER) {
        if (buyEx === sellEx) {
          col[sellEx] = { netPct: 0, stale: true };
          continue;
        }
        const opp = opportunities.find(
          (o) => o.buyExchange === (buyEx as ExchangeType) && o.sellExchange === (sellEx as ExchangeType)
        );
        col[sellEx] = opp
          ? {
              netPct: opp.netPct,
              stale: staleExchanges.has(buyEx) || staleExchanges.has(sellEx),
            }
          : { netPct: 0, stale: true };
      }
      return { buyEx, col };
    });
  }, [opportunities, staleExchanges]);

  return (
    <div className={styles.wrap}>
      <div className={styles.header}>
        <div className={styles.corner}>BUY ↓ SELL →</div>
        {EXCHANGE_ORDER.map((ex) => (
          <div key={ex} className={styles.colHead} title={EXCHANGE_META[ex].label}>
            {EXCHANGE_META[ex].label}
          </div>
        ))}
      </div>
      {rows.map(({ buyEx, col }) => (
        <div key={buyEx} className={styles.row}>
          <div className={styles.rowHead}>{EXCHANGE_META[buyEx].label}</div>
          {EXCHANGE_ORDER.map((sellEx) => (
            <HeatmapCell
              key={sellEx}
              netPct={col[sellEx]?.netPct}
              stale={col[sellEx]?.stale ?? true}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export const HeatmapMatrix = memo(HeatmapMatrixBase);
