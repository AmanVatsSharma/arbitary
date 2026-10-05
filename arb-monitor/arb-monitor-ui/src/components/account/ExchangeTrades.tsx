'use client';

import type { MyTrade } from '../../hooks/useMyTrades';
import { describeError } from '../../lib/error-messages';
import { fmtDecimal, fmtFixed, fmtPrice, fmtUtcDateTime } from '../../lib/format';
import type { Resource } from '../../lib/use-resource';
import { EmptyState, InlineAlert, Panel, Skeleton } from '../ui';
import { ListChecks } from '../ui/icons';
import table from '../ui/table.module.css';
import styles from './account.module.css';

/** Trades executed on the connected Binance account, as Binance reports them (other exchanges: see Trade, Fills). */
export function ExchangeTrades({ resource }: { resource: Resource<MyTrade[]> }) {
  const { data, loading, error } = resource;

  return (
    <Panel title="Binance trade history" flush>
      {!data && loading ? (
        <div className={styles.pad} aria-busy="true" style={{ display: 'grid', gap: 10 }}>
          <Skeleton height={14} />
          <Skeleton height={14} />
          <Skeleton height={14} width="70%" />
        </div>
      ) : !data && error ? (
        <div className={styles.pad}>
          <InlineAlert severity="error" title={describeError(error).title} detail={describeError(error).detail} />
        </div>
      ) : data && data.length === 0 ? (
        <EmptyState icon={ListChecks} title="No trades on this account yet." />
      ) : (
        data && (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">Time (UTC)</th>
                  <th scope="col">Order</th>
                  <th scope="col">Side</th>
                  <th scope="col" className={table.n}>
                    Price
                  </th>
                  <th scope="col" className={table.n}>
                    Quantity
                  </th>
                  <th scope="col" className={table.n}>
                    Value
                  </th>
                  <th scope="col" className={table.n}>
                    Fee
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.map((t) => (
                  <tr key={t.id}>
                    <td className={table.dim}>{fmtUtcDateTime(t.time)}</td>
                    <td className={table.dim}>{t.orderId}</td>
                    <td className={t.side === 'buy' ? 'buy' : 'sell'}>{t.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td className={table.n}>{fmtPrice(t.price)}</td>
                    <td className={table.n}>{fmtDecimal(t.qty)}</td>
                    <td className={table.n}>{fmtFixed(t.quoteQty)}</td>
                    <td className={table.n}>
                      {fmtDecimal(t.commission)} {t.commissionAsset}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </Panel>
  );
}
