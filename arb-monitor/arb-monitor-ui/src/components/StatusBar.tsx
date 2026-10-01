'use client';

import { memo, useEffect, useState } from 'react';
import { useDashboardState } from '../lib/stream-store';
import { fmtClock } from '../lib/format';
import styles from './ui.module.css';

/** 1 Hz clock — its own state so it never re-renders the store consumers. */
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <span className={`${styles.mono} ${styles.muted}`} suppressHydrationWarning>
      {fmtClock(now)} UTC
    </span>
  );
}

const CONN_LABEL: Record<string, string> = {
  connecting: 'CONNECTING',
  live: 'LIVE',
  reconnecting: 'RECONNECTING',
  offline: 'OFFLINE',
};

const CONN_CLASS: Record<string, string> = {
  connecting: styles.pillIdle,
  live: styles.pillLive,
  reconnecting: styles.pillWarn,
  offline: styles.pillDown,
};

const FEED_CLASS: Record<string, string> = {
  connecting: styles.pillIdle,
  live: styles.pillLive,
  reconnecting: styles.pillWarn,
  stale: styles.pillWarn,
  down: styles.pillDown,
};

function StatusBarBase() {
  const connection = useDashboardState((s) => s.connection.status);
  const feed = useDashboardState((s) => s.feed);

  const feedStatus = feed?.status ?? 'connecting';

  return (
    <div className={styles.panel} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '10px 16px', flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginRight: 'auto' }}>
        <span
          className={styles.mono}
          style={{ fontWeight: 700, fontSize: 15, letterSpacing: '0.08em' }}
        >
          ARB<span style={{ color: 'var(--accent)' }}>·</span>MONITOR
        </span>
        <span className={styles.faint}>Cross-Exchange Arbitrage Terminal</span>
      </div>

      <span className={styles.pill + ' ' + FEED_CLASS[feedStatus]}>
        <span className={styles.dot + ' ' + styles.dotPulse} />
        FEED {feedStatus.toUpperCase()}
        {feed?.usingRestFallback ? ' · REST' : ''}
      </span>

      <span className={styles.pill + ' ' + CONN_CLASS[connection]}>
        <span className={styles.dot + ' ' + styles.dotPulse} />
        {CONN_LABEL[connection]}
      </span>

      <Clock />
    </div>
  );
}

export const StatusBar = memo(StatusBarBase);
