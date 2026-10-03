'use client';

import { memo } from 'react';
import { useDashboardState } from '../lib/stream-store';
import { fmtPct, fmtPrice } from '../lib/format';
import { EXCHANGE_META } from './exchange-meta';
import styles from './ui.module.css';

/** Live log of net-positive detections this session, newest first. */
function OpportunityLogBase() {
  const events = useDashboardState((s) => s.events);
  const scans = useDashboardState((s) => s.series.length);

  const newest = [...events].reverse();

  return (
    <section className={styles.panel} aria-label="Detected edges">
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Detected Edges · Session Log</span>
        <span className={styles.faint}>{events.length} logged</span>
      </div>
      <div className={styles.logList}>
        {newest.length === 0 ? (
          <div className={styles.faint} style={{ padding: '20px 14px', textAlign: 'center' }}>
            No net-positive edge yet — monitoring all routes ({scans} scans).
            <br />
            Entries appear here the instant a route clears fees on both legs.
          </div>
        ) : (
          newest.map((e) => (
            <div key={`${e.t}-${e.buyExchange}-${e.sellExchange}`} className={styles.logRow}>
              <span className={`${styles.logTime} ${styles.mono}`}>
                {new Date(e.t).toLocaleTimeString('en-US', { hour12: false })}
              </span>
              <span className={styles.routeCell}>
                <span className={styles.exSwatch} style={{ background: EXCHANGE_META[e.buyExchange].color }} />
                {EXCHANGE_META[e.buyExchange].label}
                <span className={styles.routeArrow}>→</span>
                <span className={styles.exSwatch} style={{ background: EXCHANGE_META[e.sellExchange].color }} />
                {EXCHANGE_META[e.sellExchange].label}
              </span>
              <span className={`${styles.mono} ${styles.cellGood}`}>
                {fmtPct(e.netPct)}
              </span>
              <span className={`${styles.mono} ${styles.faint}`}>
                ${fmtPrice(e.buyPrice)} → ${fmtPrice(e.sellPrice)}
              </span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

export const OpportunityLog = memo(OpportunityLogBase);
