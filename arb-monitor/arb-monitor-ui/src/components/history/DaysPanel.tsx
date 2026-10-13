'use client';

import { useState } from 'react';
import type { HistoryDay } from '@arb-monitor/shared-types';
import { fmtMoney, fmtSignedMoney } from '../../lib/format';
import { dayLabel, netTone } from '../../lib/history-format';
import { Button, EmptyState, InlineAlert, Skeleton } from '../ui';
import { History } from '../ui/icons';
import table from '../ui/table.module.css';
import styles from './history.module.css';

const SHOWN = 30;

const count = (n: number) => (n === 0 ? <span className={styles.muted}>0</span> : String(n));

/** One row per UTC day: how many orders, how they ended, what was bought and sold, the fees, and the two-leg pairs. A row opens that day. */
export function DaysPanel({
  days,
  today,
  selected,
  error,
  onPick,
}: {
  days: HistoryDay[] | null;
  today: string;
  selected: string;
  error: string | null;
  onPick: (day: string) => void;
}) {
  const [all, setAll] = useState(false);

  if (error && !days) {
    return (
      <div className={styles.pad}>
        <InlineAlert severity="error" title="The days could not be loaded" detail={error} />
      </div>
    );
  }
  if (!days) {
    return (
      <div className={styles.pad}>
        <Skeleton height={14} />
        <Skeleton height={14} />
        <Skeleton height={14} width="70%" />
      </div>
    );
  }
  if (days.every((d) => d.orders === 0)) {
    return <EmptyState icon={History} title="No orders yet" detail="Every order placed from the Trade page or by the auto-trader will show up here, one row per day." />;
  }

  const rows = all ? days : days.slice(0, SHOWN);

  return (
    <>
      <div className={table.wrap}>
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">Day (UTC)</th>
              <th scope="col" className={table.n}>
                Orders
              </th>
              <th scope="col" className={table.n}>
                Filled
              </th>
              <th scope="col" className={table.n}>
                Open
              </th>
              <th scope="col" className={table.n}>
                Cancelled
              </th>
              <th scope="col" className={table.n}>
                Failed
              </th>
              <th scope="col" className={table.n}>
                Not confirmed
              </th>
              <th scope="col" className={table.n}>
                Bought
              </th>
              <th scope="col" className={table.n}>
                Sold
              </th>
              <th scope="col" className={table.n}>
                Fees
              </th>
              <th scope="col" className={table.n}>
                Pairs
              </th>
              <th scope="col" className={table.n}>
                Pairs result
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => {
              const tone = netTone(d.pairsNetUsd);
              return (
                <tr key={d.day} className={styles.clickRow} aria-selected={d.day === selected} onClick={() => onPick(d.day)}>
                  <td>
                    <button type="button" className={styles.linkBtn} onClick={() => onPick(d.day)} aria-label={`Open ${dayLabel(d.day, today)}`}>
                      {dayLabel(d.day, today)}
                    </button>
                  </td>
                  <td className={table.n}>{count(d.orders)}</td>
                  <td className={table.n}>{count(d.filled)}</td>
                  <td className={table.n}>{count(d.open)}</td>
                  <td className={table.n}>{count(d.cancelled)}</td>
                  <td className={table.n}>{count(d.failed)}</td>
                  <td className={table.n}>{count(d.unconfirmed)}</td>
                  <td className={table.n}>{d.buyUsd > 0 ? fmtMoney(d.buyUsd) : <span className={styles.muted}>-</span>}</td>
                  <td className={table.n}>{d.sellUsd > 0 ? fmtMoney(d.sellUsd) : <span className={styles.muted}>-</span>}</td>
                  <td className={table.n}>{d.orders === 0 ? <span className={styles.muted}>-</span> : `${fmtMoney(d.feesUsd)}${d.feesComplete ? '' : ' or more'}`}</td>
                  <td className={table.n}>{count(d.pairs)}</td>
                  <td className={`${table.n}${tone ? ` ${tone}` : ''}`}>{d.pairs === 0 ? <span className={styles.muted}>-</span> : fmtSignedMoney(d.pairsNetUsd)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!all && days.length > SHOWN && (
        <div className={styles.pager}>
          <span>Showing the last {SHOWN} days.</span>
          <Button size="sm" onClick={() => setAll(true)}>
            Show all {days.length} days
          </Button>
        </div>
      )}
    </>
  );
}
