'use client';

import { useState } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import type { PortfolioSummary } from '../../hooks/useAccount';
import { buildBalanceRows, UNVALUED_LABEL, type BalanceRow } from '../../lib/balances';
import { describeError } from '../../lib/error-messages';
import { fmtDecimal, fmtMoney } from '../../lib/format';
import type { Resource } from '../../lib/use-resource';
import { Button, EmptyState, InlineAlert, Panel, Skeleton } from '../ui';
import { Wallet } from '../ui/icons';
import table from '../ui/table.module.css';
import styles from './account.module.css';

function Row({ row }: { row: BalanceRow }) {
  return (
    <tr>
      <td>{row.asset}</td>
      <td className={table.n}>{fmtDecimal(row.free)}</td>
      <td className={table.n}>{fmtDecimal(row.locked)}</td>
      <td className={table.n}>{fmtDecimal(row.total)}</td>
      <td className={table.n}>
        {row.valueUsd === null ? <span className={styles.unvalued}>{UNVALUED_LABEL}</span> : fmtMoney(row.valueUsd)}
      </td>
    </tr>
  );
}

export function Balances({ resource, exchange }: { resource: Resource<PortfolioSummary>; exchange: ExchangeType }) {
  const [showSmall, setShowSmall] = useState(false);
  const { data, loading, error } = resource;
  const current = data?.byExchange.find((b) => b.exchange === exchange);
  const { rows, dust } = buildBalanceRows(current?.balances ?? {}, current?.unvaluedAssets ?? []);

  return (
    <Panel title="Balances" flush>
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
      ) : rows.length === 0 && dust.length === 0 ? (
        <EmptyState icon={Wallet} title="No balances" detail="This account holds no assets right now." />
      ) : (
        <>
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  <th scope="col" className={table.n}>
                    Free
                  </th>
                  <th scope="col" className={table.n}>
                    Locked
                  </th>
                  <th scope="col" className={table.n}>
                    Total
                  </th>
                  <th scope="col" className={table.n}>
                    Value
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Row key={r.asset} row={r} />
                ))}
                {showSmall && dust.map((r) => <Row key={r.asset} row={r} />)}
              </tbody>
            </table>
          </div>
          {dust.length > 0 && (
            <div className={styles.toggleRow}>
              <Button variant="ghost" size="sm" onClick={() => setShowSmall((v) => !v)} aria-expanded={showSmall}>
                {showSmall ? 'Hide small balances' : `Show small balances (${dust.length})`}
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
