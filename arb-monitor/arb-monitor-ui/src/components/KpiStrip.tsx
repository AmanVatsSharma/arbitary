'use client';

import { memo } from 'react';
import { useDashboardState } from '../lib/stream-store';
import { fmtMs, fmtPct } from '../lib/format';
import { EXCHANGE_META } from './exchange-meta';
import styles from './ui.module.css';

const QUOTE_STALE_AFTER_MS = 6_000;

/** Row of big live KPIs across the top of the terminal. */
function KpiStripBase() {
  const opportunities = useDashboardState((s) => s.opportunities);
  const quotes = useDashboardState((s) => s.quotes);
  const series = useDashboardState((s) => s.series);
  const edgeCount = useDashboardState((s) => s.events.length);

  const now = Date.now();
  const fresh = quotes.filter(
    (q) => now - q.receivedAt <= QUOTE_STALE_AFTER_MS && q.bid > 0 && q.ask > 0,
  );
  const best = opportunities[0];
  const profitable = opportunities.filter((o) => o.netPct > 0).length;
  const freshestAge = fresh.length
    ? Math.min(...fresh.map((q) => now - q.receivedAt))
    : null;
  const peak = series.length
    ? series.reduce((m, s) => (s.v > m.v ? s : m), series[0])
    : null;

  return (
    <div className={styles.kpiGrid}>
      <Kpi
        label="Best Net Edge"
        value={best ? fmtPct(best.netPct) : '—'}
        tone={best && best.netPct > 0 ? 'good' : 'neutral'}
        sub={
          best
            ? `${EXCHANGE_META[best.buyExchange].label} → ${EXCHANGE_META[best.sellExchange].label}`
            : 'collecting quotes'
        }
      />
      <Kpi
        label="Profitable Routes"
        value={`${profitable}/${opportunities.length}`}
        tone={profitable > 0 ? 'good' : 'neutral'}
        sub={`of ${opportunities.length || 12} monitored`}
      />
      <Kpi
        label="Venues Live"
        value={`${fresh.length}/${quotes.length || 4}`}
        tone={fresh.length >= 3 ? 'good' : fresh.length === 0 ? 'bad' : 'warn'}
        sub={freshestAge !== null ? `freshest ${fmtMs(freshestAge)} old` : 'waiting'}
      />
      <Kpi
        label="Session Peak Net"
        value={peak ? fmtPct(peak.v) : '—'}
        tone={peak && peak.v > 0 ? 'good' : 'neutral'}
        sub={
          peak
            ? `${new Date(peak.t).toLocaleTimeString('en-US', { hour12: false })} · ${series.length} scans`
            : '—'
        }
      />
      <Kpi
        label="Edges Detected"
        value={String(edgeCount)}
        tone={edgeCount > 0 ? 'good' : 'neutral'}
        sub="net-positive this session"
      />
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  sub: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
}) {
  const toneClass =
    tone === 'good'
      ? styles.kpiGood
      : tone === 'warn'
        ? styles.kpiWarn
        : tone === 'bad'
          ? styles.kpiBad
          : '';
  return (
    <div className={styles.kpi}>
      <div className={styles.kpiLabel}>{label}</div>
      <div className={`${styles.kpiValue} ${toneClass}`}>{value}</div>
      <div className={styles.kpiSub}>{sub}</div>
    </div>
  );
}

export const KpiStrip = memo(KpiStripBase);
