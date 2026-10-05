'use client';

import type { ExchangeType } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal, fmtMoney } from '../../lib/format';
import { Button, Dialog } from '../ui';
import { TriangleAlert } from '../ui/icons';
import styles from './trade.module.css';

/** What the user is shown, and what is sent, are the same frozen values captured when review opened. */
export interface ReviewedOrder {
  exchange: ExchangeType;
  symbol: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  size: number;
  price: number | null;
  estimatedValueUsd: number | null;
}

export function ReviewDialog({
  open,
  submitting,
  order,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  submitting: boolean;
  order: ReviewedOrder | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={open && order !== null}
      title="Review real order"
      onClose={onCancel}
      dismissible={!submitting}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onConfirm} loading={submitting} disabled={!open || submitting}>
            Place real order
          </Button>
        </>
      }
    >
      {order && (
        <>
          <div className={styles.reviewRows}>
            <div className={styles.row}>
              <span className={styles.rowLabel}>Exchange</span>
              <span className={styles.rowValue}>{exchangeLabel(order.exchange)}</span>
            </div>
            <div className={styles.row}>
              <span className={styles.rowLabel}>Symbol</span>
              <span className={`${styles.rowValue} num`}>{order.symbol}</span>
            </div>
            <div className={styles.row}>
              <span className={styles.rowLabel}>Side</span>
              <span className={`${styles.rowValue} ${order.side === 'buy' ? 'buy' : 'sell'}`}>
                {order.side === 'buy' ? 'Buy' : 'Sell'}
              </span>
            </div>
            <div className={styles.row}>
              <span className={styles.rowLabel}>Type</span>
              <span className={styles.rowValue}>{order.type === 'market' ? 'Market' : 'Limit'}</span>
            </div>
            <div className={styles.row}>
              <span className={styles.rowLabel}>Size</span>
              <span className={`${styles.rowValue} num`}>{fmtDecimal(order.size)}</span>
            </div>
            {order.type === 'limit' && order.price !== null && (
              <div className={styles.row}>
                <span className={styles.rowLabel}>Limit price</span>
                <span className={`${styles.rowValue} num`}>{fmtDecimal(order.price, 8)}</span>
              </div>
            )}
            <div className={styles.row}>
              <span className={styles.rowLabel}>Estimated value</span>
              <span className={`${styles.rowValue} ${styles.rowValueStrong} num`}>
                {order.estimatedValueUsd !== null ? fmtMoney(order.estimatedValueUsd) : 'Unavailable'}
              </span>
            </div>
          </div>
          <div className={styles.notice} role="note">
            <TriangleAlert size={16} aria-hidden />
            <span>{`This is a real order on ${exchangeLabel(order.exchange)}. It will use your ${exchangeLabel(order.exchange)} account balance and cannot be undone.`}</span>
          </div>
          {order.type === 'market' && (
            <p className={styles.fineprint}>
              {`The estimate uses the live ${exchangeLabel(order.exchange)} price when this review opened. A market order fills at the price ${exchangeLabel(order.exchange)} has when it receives the order.`}
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}
