import { ArbOpportunities } from '../../components/market/ArbOpportunities';
import { InstrumentBrowser } from '../../components/market/InstrumentBrowser';
import { QuotesMatrix } from '../../components/market/QuotesMatrix';
import styles from '../../components/market/market.module.css';
import { PageHeader } from '../../components/ui';

export default function MarketPage() {
  return (
    <>
      <PageHeader title="Market" description="Live quotes from four venues, every route ranked after fees, and every USDT pair each exchange lists." />
      <div className={styles.stack}>
        <QuotesMatrix />
        <ArbOpportunities />
        <InstrumentBrowser />
      </div>
    </>
  );
}
