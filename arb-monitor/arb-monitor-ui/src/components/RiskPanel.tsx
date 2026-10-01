'use client';

import { memo, useCallback } from 'react';
import styles from './ui.module.css';

/* Dummy risk component — shows how risk panels fit into the layout.
   Wire up to the NestJS /risk endpoint when the backend module exists. */

const riskAxes = [
  { label: 'Position Limit', used: 0.32, max: 1, color: 'var(--green)' },
  { label: 'Daily Loss Limit', used: 0.05, max: 1, color: 'var(--green)' },
  { label: 'Order Rate', used: 0.08, max: 60, color: 'var(--green)' },
  { label: 'Exposure', used: 0.18, max: 1, color: 'var(--amber)' },
];

function RiskPanelBase() {
  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Risk Controls</span>
        <span className={`${styles.pill} ${styles.pillLive}`}>
          <span className={styles.dot + ' ' + styles.dotPulse} />
          HEALTHY
        </span>
      </div>
      <div className={styles.riskList}>
        {riskAxes.map((axis) => (
          <div key={axis.label} className={styles.riskRow}>
            <div className={styles.riskLabel}>{axis.label}</div>
            <div className={styles.riskBarWrap}>
              <div
                className={styles.riskBar}
                style={{
                  width: `${Math.min(100, (axis.used / axis.max) * 100)}%`,
                  background: axis.color,
                }}
              />
            </div>
            <div className={styles.riskValue}>
              {(axis.used * 100).toFixed(0)}% / {axis.max * 100}%
            </div>
          </div>
        ))}
      </div>
      <div className={styles.panelFoot}>
        Wire up /risk endpoint to populate these values live.
      </div>
    </div>
  );
}

export const RiskPanel = memo(RiskPanelBase);
