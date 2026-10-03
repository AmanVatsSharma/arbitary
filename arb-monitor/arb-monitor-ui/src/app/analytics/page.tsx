'use client';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { PnLDashboard } from '@/components/PnLDashboard';
import styles from './analytics.module.css';

export default function AnalyticsPage() {
  return (
    <div className={styles.contentInner}>
      <h1 className={styles.pageTitle}>Analytics · Performance &amp; Reporting</h1>

      <ErrorBoundary>
        <div className={styles.panel}>
          <div className={styles.panelHead}>
            <span className={styles.panelTitle}>PnL Dashboard</span>
          </div>
          <PnLDashboard />
        </div>
      </ErrorBoundary>
    </div>
  );
}
