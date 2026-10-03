'use client';

import { memo, useCallback } from 'react';
import type { OrderRequest } from '../lib/trading-store';
import { tradingStore, useTradingState } from '../lib/trading-store';
import { useAutoTradeConfig } from '../hooks/useTrading';
import styles from './ui.module.css';

function AutoTradePanelBase() {
  const { config, updateConfig } = useAutoTradeConfig();
  // Use stable selectors — never return derived arrays from useTradingState
  const orders = useTradingState((s) => s.orders);
  const openOrders = orders.filter(
    (o) => o.status === 'pending' || o.status === 'submitted' || o.status === 'partially_filled',
  );

  const toggleEnabled = useCallback(async () => {
    await updateConfig({ enabled: !config.enabled });
  }, [config.enabled, updateConfig]);

  const cancelAll = useCallback(async () => {
    const pending = openOrders;
    for (const o of pending) {
      try {
        const res = await fetch(`/api/trades?orderId=${encodeURIComponent(o.id)}`, { method: 'DELETE' });
        if (res.ok) {
          tradingStore.updateOrder(o.id, { status: 'cancelled' });
        }
      } catch { /* silent */ }
    }
    if (pending.length > 0) {
      tradingStore.setToast({
        id: crypto.randomUUID(),
        kind: 'info',
        message: `Cancellation requested for ${pending.length} order${pending.length > 1 ? 's' : ''}`,
        ts: Date.now(),
      });
    }
  }, [openOrders]);

  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Auto-Trade Engine</span>
        <span
          className={
            styles.pill +
            ' ' +
            (config.enabled ? styles.pillLive : styles.pillIdle)
          }
        >
          <span className={styles.dot + ' ' + styles.dotPulse} />
          {config.enabled ? 'ACTIVE' : 'IDLE'}
        </span>
      </div>

      <div className={styles.autoTradeBody}>
        {/* Toggle */}
        <div className={styles.autoRow}>
          <button
            className={`${styles.btnPrimary} ${config.enabled ? styles.btnDanger : styles.btnSuccess}`}
            onClick={toggleEnabled}
            style={{
              background: config.enabled ? 'var(--red)' : 'var(--green)',
              color: '#fff',
              minWidth: 140,
            }}
          >
            {config.enabled ? 'Stop Engine' : 'Start Engine'}
          </button>
          <span className={styles.autoLabel}>
            {openOrders.length > 0
              ? `${openOrders.length} open order${openOrders.length > 1 ? 's' : ''}`
              : 'No open orders'}
          </span>
        </div>

        {/* Parameters */}
        <div className={styles.paramGrid}>
          <div className={styles.param}>
            <label className={styles.paramLabel}>Min Net Profit (%)</label>
            <input
              className={styles.field}
              type="number"
              step="0.01"
              min="0"
              value={config.minNetPct}
              onChange={(e) =>
                updateConfig({ minNetPct: parseFloat(e.target.value) || 0 })
              }
            />
          </div>
          <div className={styles.param}>
            <label className={styles.paramLabel}>Max Order Size (USD)</label>
            <input
              className={styles.field}
              type="number"
              step="1"
              min="0"
              value={config.maxOrderSizeUsd}
              onChange={(e) =>
                updateConfig({ maxOrderSizeUsd: parseFloat(e.target.value) || 0 })
              }
            />
          </div>
          <div className={styles.param}>
            <label className={styles.paramLabel}>Max Position Size (%)</label>
            <input
              className={styles.field}
              type="number"
              step="0.01"
              min="0"
              value={config.maxPositionPct}
              onChange={(e) =>
                updateConfig({ maxPositionPct: parseFloat(e.target.value) || 0 })
              }
            />
          </div>
          <div className={styles.param}>
            <label className={styles.paramLabel}>Max Open Positions</label>
            <input
              className={styles.field}
              type="number"
              step="1"
              min="1"
              max="20"
              value={config.maxOpenPositions}
              onChange={(e) =>
                updateConfig({
                  maxOpenPositions: parseInt(e.target.value, 10) || 1,
                })
              }
            />
          </div>
        </div>

        {/* Actions */}
        <button
          className={styles.btnSecondary}
          disabled={openOrders.length === 0}
          style={{ opacity: openOrders.length === 0 ? 0.4 : 1 }}
          onClick={cancelAll}
        >
          Cancel All Open Orders
        </button>
      </div>
    </div>
  );
}

export const AutoTradePanel = memo(AutoTradePanelBase);



