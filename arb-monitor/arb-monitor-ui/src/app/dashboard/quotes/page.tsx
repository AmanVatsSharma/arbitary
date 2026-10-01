'use client';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { QuotesMatrix } from '@/components/QuotesMatrix';
import { ArbOpportunities } from '@/components/ArbOpportunities';
import styles from './quotes.module.css';

export default function QuotesPage() {
  return (
    <div className={styles.contentInner}>
      <h1 className={styles.pageTitle}>Cross-Exchange Quotes</h1>

      <ErrorBoundary>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <span className={styles.panelTitle}>Live Comparison Matrix</span>
          </div>
          <QuotesMatrix />
        </section>
      </ErrorBoundary>

      <ErrorBoundary>
        <section className={styles.panel} style={{ marginTop: 18 }}>
          <div className={styles.panelHead}>
            <span className={styles.panelTitle}>Full Route Scanner</span>
          </div>
          <ArbOpportunities />
        </section>
      </ErrorBoundary>
    </div>
  );
}
