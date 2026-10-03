import type { ReactNode } from 'react';
import styles from './ui.module.css';

/** Tone colours the value only for gain/loss (buy/sell). */
export function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'buy' | 'sell';
}) {
  return (
    <div className={styles.kpi}>
      <div className={styles.kpiLabel}>{label}</div>
      <div className={`${styles.kpiValue} num${tone ? ` ${tone}` : ''}`}>{value}</div>
      {sub && <div className={styles.kpiSub}>{sub}</div>}
    </div>
  );
}
