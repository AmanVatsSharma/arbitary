'use client';

import type { ExchangeType } from '@arb-monitor/shared-types';
import type { ExchangeStatus } from '../../hooks/useExchangeStatus';
import { pickerOptions } from '../../lib/exchange-ui';
import { SegmentedControl } from '../ui';
import styles from './trade.module.css';

/**
 * Which exchange the chart, order book, ticket and open orders refer to. Every exchange can be chosen, since looking at
 * its market needs no key; when the chosen one cannot take an order (not connected, orders switched off) the line
 * underneath says why, so a disabled ticket is never a mystery.
 */
export function ExchangePicker({
  statuses,
  value,
  onChange,
  label = 'Exchange',
}: {
  statuses: ExchangeStatus[] | null;
  value: ExchangeType;
  onChange: (exchange: ExchangeType) => void;
  label?: string;
}) {
  const options = pickerOptions(statuses);
  const chosen = options.find((o) => o.value === value);
  return (
    <div className={styles.picker}>
      <div className={styles.pickerRow}>
        <span className={styles.fieldLabel}>{label}</span>
        <SegmentedControl ariaLabel="Exchange" value={value} onChange={onChange} options={options.map((o) => ({ value: o.value, label: o.label }))} />
      </div>
      {statuses !== null && chosen && chosen.reason !== null && (
        <p className={styles.pickerNote}>{`Orders on ${chosen.label}: ${chosen.reason.toLowerCase()}. Its chart and prices work without a key.`}</p>
      )}
    </div>
  );
}
