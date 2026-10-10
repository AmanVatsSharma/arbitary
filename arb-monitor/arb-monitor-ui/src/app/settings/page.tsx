import type { ExchangeType } from '@arb-monitor/shared-types';
import { ExchangeConnection } from '../../components/settings/ExchangeConnection';
import { OrderLimits } from '../../components/settings/OrderLimits';
import { RecentChanges } from '../../components/settings/RecentChanges';
import { TradingReadiness } from '../../components/settings/TradingReadiness';
import styles from '../../components/settings/settings.module.css';
import { PageHeader } from '../../components/ui';
import { EXCHANGE_ORDER } from '../../lib/exchange-meta';

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Connect your exchange accounts and set the limits every order must respect." />
      <TradingReadiness />
      <div className={styles.exchangeGrid}>
        {(EXCHANGE_ORDER as ExchangeType[]).map((exchange) => (
          <ExchangeConnection key={exchange} exchange={exchange} />
        ))}
      </div>
      <div className={styles.stack}>
        <OrderLimits />
        <RecentChanges />
      </div>
    </>
  );
}
