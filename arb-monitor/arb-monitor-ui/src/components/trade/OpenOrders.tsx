'use client';

import { useEffect, useState } from 'react';
import type { OpenOrder } from '../../hooks/useOpenOrders';
import { apiFetch } from '../../lib/api';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { describeError, type UserFacingError } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal, fmtUtcDateTime } from '../../lib/format';
import { fmtInstrumentPrice } from '../../lib/instruments';
import { statusLabel, statusTone } from '../../lib/order-status';
import type { Resource } from '../../lib/use-resource';
import { pushToast } from '../../lib/toast-store';
import { Badge, Button, Dialog, EmptyState, InlineAlert, Panel, Skeleton } from '../ui';
import { ListChecks, Plug, X } from '../ui/icons';
import table from '../ui/table.module.css';
import styles from './trade.module.css';

/** Renders what the exchange reports as open. There is no local order list, so nothing can drift or duplicate. */
export function OpenOrders({
  exchange,
  connected,
  resource,
  onChanged,
  cancelRequest,
}: {
  exchange: ExchangeType;
  connected: boolean | null;
  resource: Resource<OpenOrder[]>;
  onChanged: () => void;
  /** Asks for the cancel confirmation of one order (the chart's cancel box); each request has its own nonce. */
  cancelRequest?: { nonce: number; id: string } | null;
}) {
  const [target, setTarget] = useState<OpenOrder | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<UserFacingError | null>(null);

  // The same confirmation as the row's own cancel button, opened for an order chosen elsewhere (on the chart).
  useEffect(() => {
    if (!cancelRequest) return;
    const order = resource.data?.find((o) => o.id === cancelRequest.id);
    if (order) {
      setError(null);
      setTarget(order);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cancelRequest?.nonce]);

  async function cancelOrder() {
    if (!target) return;
    setCancelling(true);
    setError(null);
    try {
      // The order's own market goes along: orders are no longer all in the default symbol, and the exchange needs it.
      const symbolPart = target.symbol ? `&symbol=${encodeURIComponent(target.symbol)}` : '';
      await apiFetch(`/api/trades/cancel/${encodeURIComponent(target.id)}?exchange=${exchange}${symbolPart}`, { method: 'POST' });
      setTarget(null);
      pushToast({ kind: 'success', title: 'Order cancelled' });
      onChanged();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setCancelling(false);
    }
  }

  const { data, loading, error: loadError } = resource;

  return (
    <Panel title="Open orders" flush>
      {connected === false ? (
        <EmptyState
          icon={Plug}
          title={`${exchangeLabel(exchange)} is not connected`}
          detail="Open orders appear here once your API key is connected."
          action={{ label: 'Open Settings', href: '/settings' }}
        />
      ) : !data && loading ? (
        <div className={styles.tablePad} aria-busy="true" style={{ display: 'grid', gap: 10 }}>
          <Skeleton height={14} />
          <Skeleton height={14} />
          <Skeleton height={14} width="70%" />
        </div>
      ) : !data && loadError ? (
        <div className={styles.tablePad}>
          <InlineAlert severity="error" title={describeError(loadError).title} detail={describeError(loadError).detail} />
        </div>
      ) : data && data.length === 0 ? (
        <EmptyState icon={ListChecks} title="No open orders" detail="Limit orders that have not filled yet will show here." />
      ) : (
        data && (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">Time (UTC)</th>
                  <th scope="col">Symbol</th>
                  <th scope="col">Side</th>
                  <th scope="col">Type</th>
                  <th scope="col" className={table.n}>
                    Size
                  </th>
                  <th scope="col" className={table.n}>
                    Price
                  </th>
                  <th scope="col" className={table.n}>
                    Filled
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.map((o) => (
                  <tr key={o.id}>
                    <td className={table.dim}>{fmtUtcDateTime(o.createdAt)}</td>
                    <td>{o.symbol ?? '-'}</td>
                    <td className={o.side === 'buy' ? 'buy' : 'sell'}>{o.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td>{o.type === 'market' ? 'Market' : 'Limit'}</td>
                    <td className={table.n}>{fmtDecimal(o.size)}</td>
                    <td className={table.n}>{o.price !== undefined ? fmtInstrumentPrice(o.price) : '-'}</td>
                    <td className={table.n}>{fmtDecimal(o.filledSize)}</td>
                    <td>
                      <Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge>
                    </td>
                    <td>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={X}
                        aria-label={`Cancel order ${o.id}`}
                        title="Cancel order"
                        onClick={() => {
                          setError(null);
                          setTarget(o);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <Dialog
        open={target !== null}
        title="Cancel this order?"
        onClose={() => setTarget(null)}
        dismissible={!cancelling}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTarget(null)} disabled={cancelling}>
              Keep order
            </Button>
            <Button variant="danger" loading={cancelling} onClick={cancelOrder}>
              Cancel order
            </Button>
          </>
        }
      >
        {target && (
          <p>
            {target.side === 'buy' ? 'Buy' : 'Sell'} <span className="num">{fmtDecimal(target.size)}</span>{' '}
            {target.symbol ?? ''} ({target.type}) will be cancelled on {exchangeLabel(exchange)}. Any part that already filled stays filled.
          </p>
        )}
        {error && (
          <div style={{ marginTop: 12 }}>
            <InlineAlert severity="error" title={error.title} detail={error.detail} />
          </div>
        )}
      </Dialog>
    </Panel>
  );
}
