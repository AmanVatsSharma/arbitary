'use client';

import type { ShadowRecord } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoneyWhole, fmtSignedMoney, fmtUtcDateTime } from '../../lib/format';
import { fmtBps, lifetimeLabel, rttLabel } from '../../lib/scanner-format';
import { Badge } from '../ui';
import table from '../ui/table.module.css';

/** Gaps the scanner saw: when, how long they stayed open, how good they were, and whether they outlived an order's delay. */
export function ShadowTable({ rows, open, scanMs }: { rows: ShadowRecord[]; open: boolean; scanMs: number }) {
  return (
    <div className={table.wrap}>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">Pair</th>
            <th scope="col">Route</th>
            <th scope="col">First seen</th>
            <th scope="col" className={table.n}>
              Stayed open
            </th>
            <th scope="col" className={table.n}>
              Best gap after fees
            </th>
            <th scope="col" className={table.n}>
              Size
            </th>
            <th scope="col" className={table.n}>
              Would have made
            </th>
            <th scope="col" className={table.n}>
              Order delay
            </th>
            <th scope="col">{open ? 'State' : 'Outlived the delay'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const delay = r.buyRttMs !== null && r.sellRttMs !== null ? Math.max(r.buyRttMs, r.sellRttMs) : null;
            return (
              <tr key={r.id}>
                <td>{r.symbol}</td>
                <td className={table.dim}>
                  {exchangeLabel(r.buyExchange)} to {exchangeLabel(r.sellExchange)}
                </td>
                <td className={table.dim}>{fmtUtcDateTime(r.openedAt)}</td>
                <td className={table.n}>{lifetimeLabel(r.lifetimeMs, scanMs)}</td>
                <td className={`${table.n} buy`}>{fmtBps(r.peakNetBps)}</td>
                <td className={table.n}>{r.sizedNotionalUsd === null ? '-' : fmtMoneyWhole(r.sizedNotionalUsd)}</td>
                <td className={table.n}>{r.expectedProfitUsd === null ? '-' : fmtSignedMoney(r.expectedProfitUsd)}</td>
                <td className={table.n}>{rttLabel(r.buyRttMs, r.sellRttMs)}</td>
                <td>{open ? <Badge tone="accent">open now</Badge> : delay === null ? '-' : r.lifetimeMs === 0 ? 'cannot tell' : r.lifetimeMs > delay ? 'yes' : 'no'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
