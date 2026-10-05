'use client';

import type { ExchangeType } from '@arb-monitor/shared-types';
import type { ExchangeStatus } from '../../hooks/useExchangeStatus';
import { pickerOptions } from '../../lib/exchange-ui';
import { SegmentedControl } from '../ui';
import styles from './trade.module.css';

/**
 * Which exchange the ticket, open orders and balances refer to. An exchange that cannot take an order right now
 * (not connected, orders switched off) is disabled, and the line underneath says why, so nothing is a mystery.
 */
export function ExchangePicker({
  statuses,
  value,
  onChange,
}: {
  statuses: ExchangeStatus[] | null;
  value: ExchangeType;
  onChange: (exchange: ExchangeType) => void;
}) {
  const options = pickerOptions(statuses);
  const unavailable = options.filter((o) => o.disabled && o.reason !== null && o.value !== value);
  return (
    <div className={styles.picker}>
      <div className={styles.pickerRow}>
        <span className={styles.fieldLabel}>Exchange</span>
        <SegmentedControl
          ariaLabel="Exchange"
          value={value}
          onChange={onChange}
          options={options.map((o) => ({ value: o.value, label: o.label, disabled: o.disabled && o.value !== value }))}
        />
      </div>
      {unavailable.length > 0 && (
        <p className={styles.pickerNote}>
          {unavailable.map((o) => `${o.label}: ${o.reason?.toLowerCase()}`).join('. ')}.
        </p>
      )}
    </div>
  );
}
