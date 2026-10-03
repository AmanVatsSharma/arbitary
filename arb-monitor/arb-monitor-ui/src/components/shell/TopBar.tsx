'use client';

import Link from 'next/link';
import { useExchangeStatus } from '../../hooks/useExchangeStatus';
import { agoLabel } from '../../lib/format';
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

/** Always shows which key is connected, so the owner notices if someone replaced it. */
function KeyChip() {
  const { data, error, loading } = useExchangeStatus();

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
  if (!data.ready.masterKey || !data.ready.database) {
    return (
      <Link href="/settings" className={styles.chipLink}>
        <Badge tone="warn" icon={TriangleAlert}>
          Key storage unavailable
        </Badge>
      </Link>
    );
  }
  if (!data.connected) {
    return (
      <Link href="/settings" className={styles.chipLink}>
        <Badge tone="warn" icon={TriangleAlert}>
          Binance not connected
        </Badge>
      </Link>
    );
  }
  const verified = data.verifiedAt ? Date.parse(data.verifiedAt) : NaN;
  return (
    <Link href="/settings" className={styles.chipLink}>
      <Badge icon={KeyRound}>
        <span className="num">{`…${data.keyHint ?? ''}`}</span>
        {Number.isFinite(verified) && <span className={styles.chipMuted}>Verified {agoLabel(verified)}</span>}
      </Badge>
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
        <KeyChip />
      </div>
    </header>
  );
}
