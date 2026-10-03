'use client';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { OrderPanel } from '@/components/OrderPanel';
import { AutoTradePanel } from '@/components/AutoTradePanel';
import { TradeHistory } from '@/components/TradeHistory';
import { DualLegPanel } from '@/components/DualLegPanel';
import styles from './trade.module.css';

export default function TradePage() {
  return (
    <div className={styles.contentInner}>
      <h1 className={styles.pageTitle}>Trade Execution</h1>

      <div className={styles.tradeGrid}>
        {/* Left: order panels */}
        <div className={styles.orderCol}>
          <ErrorBoundary>
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <span className={styles.panelTitle}>Single-Leg Order</span>
              </div>
              <OrderPanel />
            </div>
          </ErrorBoundary>

          <ErrorBoundary>
            <DualLegPanel />
          </ErrorBoundary>
        </div>

        {/* Right: auto-trade + history */}
        <div className={styles.rightCol}>
          <ErrorBoundary>
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <span className={styles.panelTitle}>Auto-Trade Engine</span>
              </div>
              <AutoTradePanel />
            </div>
          </ErrorBoundary>

          <ErrorBoundary>
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <span className={styles.panelTitle}>Recent Fills</span>
              </div>
              <TradeHistory />
            </div>
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
