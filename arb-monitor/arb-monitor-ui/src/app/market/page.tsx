import { ArbOpportunities } from '../../components/market/ArbOpportunities';
import { QuotesMatrix } from '../../components/market/QuotesMatrix';
import styles from '../../components/market/market.module.css';
import { PageHeader } from '../../components/ui';

export default function MarketPage() {
  return (
    <>
      <PageHeader title="Market" description="Live quotes from four venues and every route ranked after fees." />
      <div className={styles.stack}>
        <QuotesMatrix />
        <ArbOpportunities />
      </div>
    </>
  );
}
