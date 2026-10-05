'use client';

import Link from 'next/link';
import { useExchangeStatuses } from '../../hooks/useExchangeStatus';
import { useDashboardState } from '../../lib/stream-store';
import { Badge, Skeleton, StatusDot, type Tone } from '../ui';
import { KeyRound, TriangleAlert } from '../ui/icons';
import styles from './AppShell.module.css';

const FEED_TONE: Record<string, Tone> = {
  live: 'accent',
  connecting: 'neutral',
  reconnecting: 'warn',
  stale: 'warn',
  down: 'sell',
};

/** "Binance feed: live" on wide screens; just the status word where space is tight. */
function FeedLabel({ children }: { children: string }) {
  return (
    <>
      <span className={styles.hideNarrow}>Binance feed: </span>
      {children}
    </>
  );
}

function FeedChip() {
  const connection = useDashboardState((s) => s.connection.status);
  const feed = useDashboardState((s) => s.feed);

  // Until the browser stream is live, the feed state is unknown; say so instead of guessing.
  if (connection !== 'live' || !feed) {
    const label = connection === 'offline' ? 'offline' : connection === 'reconnecting' ? 'reconnecting' : 'connecting';
    return (
      <StatusDot tone={connection === 'offline' ? 'sell' : connection === 'reconnecting' ? 'warn' : 'neutral'}>
        <FeedLabel>{label}</FeedLabel>
      </StatusDot>
    );
  }
  return (
    <span className={styles.chipGroup}>
      <StatusDot tone={FEED_TONE[feed.status] ?? 'neutral'}>
        <FeedLabel>{feed.status}</FeedLabel>
      </StatusDot>
      {feed.usingRestFallback && <Badge tone="warn">REST fallback</Badge>}
    </span>
  );
}

/** Always shows which keys are connected, exchange by exchange, so the owner notices if one is replaced. */
function KeyChips() {
  const { data, error, loading } = useExchangeStatuses();

  if (!data) {
    if (loading) return <Skeleton width={150} height={22} />;
    return (
      <Link href="/settings" className={styles.chipLink} title={error?.message}>
        <Badge tone="warn" icon={TriangleAlert}>
          Status unavailable
        </Badge>
      </Link>
    );
  }
  const first = data[0];
  if (first && (!first.ready.masterKey || !first.ready.database)) {
    return (
      <Link href="/settings" className={styles.chipLink}>
        <Badge tone="warn" icon={TriangleAlert}>
          Key storage unavailable
        </Badge>
      </Link>
    );
  }
  const connected = data.filter((s) => s.connected);
  if (connected.length === 0) {
    return (
      <Link href="/settings" className={styles.chipLink}>
        <Badge tone="warn" icon={TriangleAlert}>
          No exchange connected
        </Badge>
      </Link>
    );
  }
  return (
    <Link href="/settings" className={styles.chipLink}>
      <span className={styles.chipGroup}>
        {connected.map((s) => (
          <Badge key={s.exchange} icon={KeyRound} tone={s.ordersEnabled ? undefined : 'neutral'}>
            <span title={s.ordersEnabled ? undefined : 'Orders are switched off on this server'}>
              {s.label} <span className="num">{`…${s.keyHint ?? ''}`}</span>
            </span>
          </Badge>
        ))}
      </span>
    </Link>
  );
}

export function TopBar() {
  return (
    <header className={styles.topbar}>
      <span className={styles.hideNarrow}>
        <Badge>Spot, mainnet</Badge>
      </span>
      <div className={styles.topbarRight}>
        <FeedChip />
        <KeyChips />
      </div>
    </header>
  );
}
