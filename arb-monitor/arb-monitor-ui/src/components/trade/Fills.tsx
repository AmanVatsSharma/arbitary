'use client';

import { exchangeLabel } from '../../lib/exchange-meta';
import type { Fill } from '../../hooks/useFills';
import { describeError } from '../../lib/error-messages';
import { fmtDecimal, fmtPrice, fmtUtcDateTime } from '../../lib/format';
import type { Resource } from '../../lib/use-resource';
import { EmptyState, InlineAlert, Panel, Skeleton } from '../ui';
import { ListChecks } from '../ui/icons';
import table from '../ui/table.module.css';
import styles from './trade.module.css';

/** Fills recorded from real exchange responses, newest first (the server already orders them). */
export function Fills({ resource }: { resource: Resource<Fill[]> }) {
  const { data, loading, error } = resource;

  return (
    <Panel title="Recent fills" flush>
      {!data && loading ? (
        <div className={styles.tablePad} aria-busy="true" style={{ display: 'grid', gap: 10 }}>
          <Skeleton height={14} />
          <Skeleton height={14} />
          <Skeleton height={14} width="70%" />
        </div>
      ) : !data && error ? (
        <div className={styles.tablePad}>
          <InlineAlert severity="error" title={describeError(error).title} detail={describeError(error).detail} />
        </div>
      ) : data && data.length === 0 ? (
        <EmptyState icon={ListChecks} title="No fills yet" detail="Executed trades will be listed here." />
      ) : (
        data && (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">Time (UTC)</th>
                  <th scope="col">Exchange</th>
                  <th scope="col">Symbol</th>
                  <th scope="col">Side</th>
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
                {data.map((f) => (
                  <tr key={f.id}>
                    <td className={table.dim}>{fmtUtcDateTime(f.timestamp)}</td>
                    <td>{exchangeLabel(f.exchange)}</td>
                    <td>{f.symbol ?? '-'}</td>
                    <td className={f.side === 'buy' ? 'buy' : 'sell'}>{f.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td className={table.n}>{fmtPrice(f.price)}</td>
                    <td className={table.n}>{fmtDecimal(f.size)}</td>
                    <td className={table.n}>
                      {fmtDecimal(f.fee)}
                      {f.feeAsset ? ` ${f.feeAsset}` : ''}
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
