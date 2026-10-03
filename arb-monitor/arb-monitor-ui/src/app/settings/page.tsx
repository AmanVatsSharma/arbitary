import { ExchangeConnection } from '../../components/settings/ExchangeConnection';
import { OrderLimits } from '../../components/settings/OrderLimits';
import { RecentChanges } from '../../components/settings/RecentChanges';
import styles from '../../components/settings/settings.module.css';
import { PageHeader } from '../../components/ui';

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Connect your Binance account and set the limits orders must respect." />
      <div className={styles.stack}>
        <ExchangeConnection />
        <OrderLimits />
        <RecentChanges />
      </div>
    </>
  );
}
