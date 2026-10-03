'use client';

import { LatencyCard } from '../../components/system/LatencyCard';
import { SummaryTable } from '../../components/system/SummaryTable';
import { healthLabel } from '../../components/system/health';
import styles from '../../components/system/system.module.css';
import { Badge, PageHeader, StatusDot, type Tone } from '../../components/ui';
import { useNow } from '../../hooks/useNow';
import { EXCHANGE_ORDER } from '../../lib/exchange-meta';
import { agoLabel } from '../../lib/format';
import { useDashboardState } from '../../lib/stream-store';

const FEED_TONE: Record<string, Tone> = {
  live: 'accent',
  connecting: 'neutral',
  reconnecting: 'warn',
  stale: 'warn',
  down: 'sell',
};

/** Where the Binance market feed stands, as reported by the backend, and when we last heard from it. */
function FeedLine() {
  const feed = useDashboardState((s) => s.feed);
  const lastEventAt = useDashboardState((s) => s.connection.lastEventAt);
  const now = useNow();

  return (
    <div className={styles.feedLine}>
      {feed ? (
        <StatusDot tone={FEED_TONE[feed.status] ?? 'neutral'}>Binance feed: {healthLabel(feed.status).toLowerCase()}</StatusDot>
      ) : (
        <StatusDot>Binance feed: waiting for first update</StatusDot>
      )}
      {feed?.usingRestFallback && <Badge tone="warn">REST fallback</Badge>}
      {feed && feed.reconnectAttempts > 0 && <span>Reconnect attempts: {feed.reconnectAttempts}</span>}
      {lastEventAt !== null && <span>Last update {agoLabel(Math.min(lastEventAt, now))}</span>}
    </div>
  );
}

export default function SystemPage() {
  const summary = useDashboardState((s) => s.latencySummary);
  const history = useDashboardState((s) => s.latencyHistory);

  return (
    <>
      <PageHeader title="System" description="Venue latency and market feed health." />
      <FeedLine />
      <div className={styles.grid}>
        {EXCHANGE_ORDER.map((key) => (
          <LatencyCard
            key={key}
            exchange={key}
            summary={summary.find((s) => s.exchange === key)}
            history={history[key]}
          />
        ))}
      </div>
      <SummaryTable />
    </>
  );
}
