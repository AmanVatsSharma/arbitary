'use client';

import type { ExchangeType } from '@arb-monitor/shared-types';
import { describeError, isOutcomeUncertain } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal, fmtPrice } from '../../lib/format';
import { statusLabel, statusTone } from '../../lib/order-status';
import type { FlowState } from '../../lib/ticket-flow';
import { Badge, Button, InlineAlert } from '../ui';
import { CircleCheck } from '../ui/icons';
import styles from './trade.module.css';

/** Shows exactly what the server answered: the order the exchange accepted, or the reason it did not. */
export function OrderResult({ exchange, flow, onReset }: { exchange: ExchangeType; flow: FlowState; onReset: () => void }) {
  const label = exchangeLabel(exchange);
  if (flow.order) {
    const o = flow.order;
    return (
      <div>
        <div className={styles.resultHead}>
          <CircleCheck size={18} aria-hidden />
          Order accepted by {label}
        </div>
        <div className={styles.resultRows}>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Order ID</span>
            <span className={`${styles.rowValue} num`}>{o.id}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Status</span>
            <Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Filled</span>
            <span className={`${styles.rowValue} num`}>
              {fmtDecimal(o.filledSize)} / {fmtDecimal(o.size)}
            </span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Average price</span>
            <span className={`${styles.rowValue} num`}>
              {o.avgFillPrice !== undefined && o.filledSize > 0 ? fmtPrice(o.avgFillPrice) : 'Not filled yet'}
            </span>
          </div>
        </div>
        <Button variant="primary" onClick={onReset}>
          New order
        </Button>
      </div>
    );
  }

  if (flow.error) {
    const shown = describeError(flow.error);
    const unconfirmed = isOutcomeUncertain(flow.error);
    return (
      <div>
        <InlineAlert
          severity={unconfirmed ? 'warning' : shown.severity}
          title={unconfirmed ? 'Order status unknown' : shown.title}
          detail={
            unconfirmed
              ? `${shown.detail} The order may still have reached ${label}. Check your open orders and trade history on ${label} before placing another order, so the same trade is not sent twice.`
              : shown.detail
          }
          action={shown.action}
        />
        <div className={styles.resultActions}>
          {unconfirmed ? (
            <Button onClick={onReset}>{`I have checked ${label}`}</Button>
          ) : (
            <Button variant="primary" onClick={onReset}>
              Back to ticket
            </Button>
          )}
        </div>
      </div>
    );
  }

  return null;
}
