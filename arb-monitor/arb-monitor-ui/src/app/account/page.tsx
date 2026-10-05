'use client';

import { useState } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { Balances } from '../../components/account/Balances';
import { ExchangeTrades } from '../../components/account/ExchangeTrades';
import styles from '../../components/account/account.module.css';
import { Button, EmptyState, Kpi, PageHeader, SegmentedControl } from '../../components/ui';
import { Plug, RefreshCw } from '../../components/ui/icons';
import { useAccount } from '../../hooks/useAccount';
import { useExchangeStatuses } from '../../hooks/useExchangeStatus';
import { useMyTrades } from '../../hooks/useMyTrades';
import { useNow } from '../../hooks/useNow';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoney } from '../../lib/format';

export default function AccountPage() {
  const statuses = useExchangeStatuses();
  const connectedList = (statuses.data ?? []).filter((s) => s.connected);
  // null until the statuses have loaded; true when at least one exchange has keys connected.
  const connected = statuses.data ? connectedList.length > 0 : null;
  const [choice, setChoice] = useState<ExchangeType | null>(null);
  const exchange: ExchangeType =
    choice && connectedList.some((s) => s.exchange === choice) ? choice : (connectedList[0]?.exchange ?? 'binance');

  const account = useAccount(connected === true);
  const trades = useMyTrades(connectedList.some((s) => s.exchange === 'binance'));
  const now = useNow();
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([account.refresh(), trades.refresh()]);
    } finally {
      setRefreshing(false);
    }
  }

  const current = account.data?.byExchange.find((b) => b.exchange === exchange);
  const unvalued = current?.unvaluedAssets?.length ?? 0;
  const assetCount = current ? Object.values(current.balances).filter((b) => b.total > 0).length : 0;
  const ageSeconds = account.updatedAt ? Math.max(0, Math.round((now - account.updatedAt) / 1000)) : null;
  const label = exchangeLabel(exchange);

  return (
    <>
      <PageHeader
        title="Account"
        description="Live balances from every connected exchange account."
        actions={
          connected ? (
            <div className={styles.headerActions}>
              {ageSeconds !== null && <span>Updated {ageSeconds}s ago</span>}
              <Button icon={RefreshCw} onClick={refresh} loading={refreshing}>
                Refresh
              </Button>
            </div>
          ) : null
        }
      />

      {connected === false ? (
        <EmptyState
          icon={Plug}
          title="Connect an exchange to see your account"
          detail="Balances appear once an API key is connected."
          action={{ label: 'Open Settings', href: '/settings' }}
        />
      ) : (
        <>
          {connectedList.length > 1 && (
            <div className={styles.picker}>
              <SegmentedControl
                ariaLabel="Exchange"
                value={exchange}
                onChange={setChoice}
                options={connectedList.map((s) => ({ value: s.exchange, label: s.label }))}
              />
            </div>
          )}
          <div className={styles.kpis}>
            <Kpi
              label="Total across exchanges"
              value={account.data ? fmtMoney(account.data.totalValue) : '-'}
              sub="Valued at live prices"
            />
            <Kpi label={`${label} value`} value={current ? fmtMoney(current.estimatedValue) : '-'} sub={`Assets on ${label}`} />
            <Kpi label="Assets" value={account.data ? String(assetCount) : '-'} sub="With a non-zero balance" />
            <Kpi label="Unvalued" value={account.data ? String(unvalued) : '-'} sub="No USDT market price, not included in the total" />
          </div>
          <div className={styles.stack}>
            <Balances resource={account} exchange={exchange} />
            {exchange === 'binance' && <ExchangeTrades resource={trades} />}
          </div>
        </>
      )}
    </>
  );
}
