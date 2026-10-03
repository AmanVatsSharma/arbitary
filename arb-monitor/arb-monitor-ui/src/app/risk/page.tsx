'use client';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { RiskPanel } from '@/components/RiskPanel';
import styles from './risk.module.css';

export default function RiskPage() {
  return (
    <div className={styles.contentInner}>
      <h1 className={styles.pageTitle}>Risk &amp; Positions</h1>

      <ErrorBoundary>
        <div className={styles.panel}>
          <div className={styles.panelHead}>
            <span className={styles.panelTitle}>Risk Monitor</span>
          </div>
          <RiskPanel />
        </div>
      </ErrorBoundary>
    </div>
  );
}
