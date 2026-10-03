'use client';

import { useState } from 'react';
import { Balances } from '../../components/account/Balances';
import { ExchangeTrades } from '../../components/account/ExchangeTrades';
import styles from '../../components/account/account.module.css';
import { Button, EmptyState, Kpi, PageHeader } from '../../components/ui';
import { Plug, RefreshCw } from '../../components/ui/icons';
import { useAccount } from '../../hooks/useAccount';
import { useExchangeStatus } from '../../hooks/useExchangeStatus';
import { useMyTrades } from '../../hooks/useMyTrades';
import { useNow } from '../../hooks/useNow';
import { fmtMoney } from '../../lib/format';

export default function AccountPage() {
  const status = useExchangeStatus();
  const connected = status.data ? status.data.connected : null;
  const account = useAccount(connected === true);
  const trades = useMyTrades(connected === true);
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

  const binance = account.data?.byExchange.find((b) => b.exchange === 'binance');
  const unvalued = binance?.unvaluedAssets?.length ?? 0;
  const assetCount = binance ? Object.values(binance.balances).filter((b) => b.total > 0).length : 0;
  const ageSeconds = account.updatedAt ? Math.max(0, Math.round((now - account.updatedAt) / 1000)) : null;

  return (
    <>
      <PageHeader
        title="Account"
        description="Live balances and trade history from your connected Binance account."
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
          title="Connect Binance to see your account"
          detail="Balances and trade history appear once your API key is connected."
          action={{ label: 'Open Settings', href: '/settings' }}
        />
      ) : (
        <>
          <div className={styles.kpis}>
            <Kpi
              label="Account value"
              value={account.data ? fmtMoney(account.data.totalValue) : '-'}
              sub="Valued at live Binance prices"
            />
            <Kpi label="Assets" value={account.data ? String(assetCount) : '-'} sub="With a non-zero balance" />
            <Kpi
              label="Unvalued"
              value={account.data ? String(unvalued) : '-'}
              sub="No USDT market price, not included in the total"
            />
          </div>
          <div className={styles.stack}>
            <Balances resource={account} />
            <ExchangeTrades resource={trades} />
          </div>
        </>
      )}
    </>
  );
}
