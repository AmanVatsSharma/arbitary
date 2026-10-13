'use client';

import Link from 'next/link';
import type { HistoryOrder } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal, fmtMoney, fmtUtcDateTime } from '../../lib/format';
import { feeLabel, fillText, sourceLabel, statusLabel, statusTone } from '../../lib/history-format';
import { buildTradeHref } from '../../lib/trade-params';
import { Badge, Button, Dialog } from '../ui';
import table from '../ui/table.module.css';
import styles from './history.module.css';

const money = (v: number | null): string => (v === null ? '-' : fmtMoney(v));

/** One order in full: what was asked, what happened, why it failed, the fills with their fees, and where it came from. */
export function OrderDialog({ order, onClose }: { order: HistoryOrder | null; onClose: () => void }) {
  return (
    <Dialog
      open={order !== null}
      title={order ? `${order.side === 'buy' ? 'Buy' : 'Sell'} ${order.symbol ?? ''} on ${exchangeLabel(order.exchange)}` : ''}
      onClose={onClose}
      footer={
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      {order && (
        <div className={styles.detail}>
          {order.reason && (
            <div className={styles.reason}>
              <strong>{order.status === 'failed' ? 'Why it failed: ' : 'Note: '}</strong>
              {order.reason}
            </div>
          )}

          <dl className={styles.rows}>
            <div>
              <dt>Status</dt>
              <dd>
                <Badge tone={statusTone(order.status)}>{statusLabel(order.status)}</Badge>
              </dd>
            </div>
            <div>
              <dt>Placed</dt>
              <dd className="num">{fmtUtcDateTime(order.at)}</dd>
            </div>
            <div>
              <dt>Type</dt>
              <dd>{order.type === 'limit' ? `Limit${order.price !== null ? ` at ${fmtDecimal(order.price)}` : ''}` : 'Market'}</dd>
            </div>
            <div>
              <dt>Size asked</dt>
              <dd className="num">{fmtDecimal(order.size)}</dd>
            </div>
            <div>
              <dt>Traded</dt>
              <dd className="num">{fillText(order)}</dd>
            </div>
            <div>
              <dt>Value when placed</dt>
              <dd className="num">{money(order.notionalUsd)}</dd>
            </div>
            <div>
              <dt>Value traded</dt>
              <dd className="num">{money(order.filledUsd)}</dd>
            </div>
            <div>
              <dt>Fees</dt>
              <dd className="num">{feeLabel(order)}</dd>
            </div>
            <div>
              <dt>Came from</dt>
              <dd>{sourceLabel(order.source)}</dd>
            </div>
            {order.pairId && (
              <div>
                <dt>Pair</dt>
                <dd className="num">{order.pairId}</dd>
              </div>
            )}
            <div>
              <dt>Our id</dt>
              <dd className="num">{order.id}</dd>
            </div>
            <div>
              <dt>{exchangeLabel(order.exchange)} order id</dt>
              <dd className="num">{order.exchangeOrderId ?? 'not recorded'}</dd>
            </div>
          </dl>

          {order.stale && (
            <p className={styles.detailText}>
              This is the last status we saw, and the order may have moved on the exchange since (filled, cancelled or still resting). Use &quot;Check open orders&quot; on the page to ask the exchange.
            </p>
          )}

          <div className={styles.detailBlock}>
            <h3>Fills</h3>
            {order.fills.length === 0 ? (
              <p className={styles.detailText}>No fill was recorded for this order.</p>
            ) : (
              <div className={table.wrap}>
                <table className={table.table}>
                  <thead>
                    <tr>
                      <th scope="col">Time (UTC)</th>
                      <th scope="col" className={table.n}>
                        Price
                      </th>
                      <th scope="col" className={table.n}>
                        Size
                      </th>
                      <th scope="col" className={table.n}>
                        Fee
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.fills.map((f) => (
                      <tr key={f.id}>
                        <td className={table.dim}>{fmtUtcDateTime(f.at)}</td>
                        <td className={table.n}>{fmtDecimal(f.price)}</td>
                        <td className={table.n}>{fmtDecimal(f.size)}</td>
                        <td className={table.n}>
                          {fmtDecimal(f.fee)} {f.feeAsset ?? ''}
                          {f.feeUsd !== null && f.feeAsset && f.feeAsset.toUpperCase() !== 'USDT' ? ` (${fmtMoney(f.feeUsd)})` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {order.symbol && (
            <p className={styles.links}>
              <Link href={buildTradeHref(order.exchange, order.symbol)}>Open {order.symbol} on {exchangeLabel(order.exchange)}</Link>
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
