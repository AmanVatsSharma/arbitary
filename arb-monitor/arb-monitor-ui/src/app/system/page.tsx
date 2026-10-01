'use client';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { LatencyCard } from '@/components/LatencyCard';
import { SummaryTable } from '@/components/SummaryTable';
import { StatusBar } from '@/components/StatusBar';
import { useDashboardState } from '@/lib/stream-store';
import { EXCHANGE_ORDER } from '@/components/exchange-meta';
import styles from './system.module.css';

export default function SystemPage() {
  const summary = useDashboardState((s) => s.latencySummary);
  const history = useDashboardState((s) => s.latencyHistory);

  return (
    <div className={styles.contentInner}>
      <h1 className={styles.pageTitle}>System · Latency &amp; Health</h1>

      <ErrorBoundary>
        <StatusBar />
      </ErrorBoundary>

      <div className={styles.latGrid}>
        {EXCHANGE_ORDER.map((key) => (
          <ErrorBoundary key={key}>
            <LatencyCard
              summary={summary.find((s) => s.exchange === key)}
              history={history[key]}
              isFastest={false}
            />
          </ErrorBoundary>
        ))}
      </div>

      <div style={{ marginTop: 18 }}>
        <ErrorBoundary>
          <SummaryTable />
        </ErrorBoundary>
      </div>
    </div>
  );
}
