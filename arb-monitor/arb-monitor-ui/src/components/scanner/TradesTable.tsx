'use client';

import type { TraderTrade } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoneyWhole, fmtSignedMoney, fmtUtcDateTime } from '../../lib/format';
import { fmtBps } from '../../lib/scanner-format';
import { statusLabel, statusTone } from '../../lib/trader-format';
import { Badge } from '../ui';
import table from '../ui/table.module.css';
import styles from './scanner.module.css';

/** What the trader did: when, on which route, at what size, what it expected, what it made, and how it ended. */
export function TradesTable({ trades }: { trades: TraderTrade[] }) {
  return (
    <div className={table.wrap}>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Mode</th>
            <th scope="col">Pair</th>
            <th scope="col">Route</th>
            <th scope="col" className={table.n}>
              Size
            </th>
            <th scope="col" className={table.n}>
              Expected
            </th>
            <th scope="col" className={table.n}>
              Result
            </th>
            <th scope="col">How it ended</th>
            <th scope="col" className={table.n}>
              Took
            </th>
            <th scope="col">Note</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => (
            <tr key={t.id}>
              <td className={table.dim}>{fmtUtcDateTime(t.at)}</td>
              <td>
                <Badge tone={t.mode === 'live' ? 'sell' : 'accent'}>{t.mode === 'live' ? 'Live' : 'Dry run'}</Badge>
              </td>
              <td>{t.symbol}</td>
              <td className={table.dim}>
                {exchangeLabel(t.buyExchange)} to {exchangeLabel(t.sellExchange)}
              </td>
              <td className={table.n}>{fmtMoneyWhole(t.notionalUsd)}</td>
              <td className={table.n}>
                {fmtBps(t.expectedNetBps)} / {fmtSignedMoney(t.expectedProfitUsd)}
              </td>
              <td className={`${table.n} ${t.realizedProfitUsd === null ? '' : t.realizedProfitUsd >= 0 ? 'buy' : 'sell'}`}>{t.realizedProfitUsd === null ? '-' : fmtSignedMoney(t.realizedProfitUsd)}</td>
              <td>
                <Badge tone={statusTone(t.status)}>{statusLabel(t.status)}</Badge>
              </td>
              <td className={table.n}>{t.latencyMs === null ? '-' : `${t.latencyMs} ms`}</td>
              <td className={styles.noteCell} title={t.note ?? undefined}>
                {t.note ?? ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
