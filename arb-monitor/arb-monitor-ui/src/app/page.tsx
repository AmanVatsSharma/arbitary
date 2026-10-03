'use client';

import Link from 'next/link';
import { ArbOpportunities } from '../components/market/ArbOpportunities';
import { BestRoute } from '../components/market/BestRoute';
import { QuotesMatrix } from '../components/market/QuotesMatrix';
import styles from '../components/market/market.module.css';
import { Kpi, PageHeader } from '../components/ui';
import { useAccount } from '../hooks/useAccount';
import { useExchangeStatus } from '../hooks/useExchangeStatus';
import { useNow } from '../hooks/useNow';
import { EXCHANGE_ORDER, exchangeLabel } from '../lib/exchange-meta';
import { fmtMoney, fmtMs, fmtPct } from '../lib/format';
import { freshQuotes } from '../lib/market-math';
import { useDashboardState } from '../lib/stream-store';

/** Four KPIs, each from a live source: the market stream or the connected Binance account. Nothing else. */
export default function OverviewPage() {
  const opportunities = useDashboardState((s) => s.opportunities);
  const quotes = useDashboardState((s) => s.quotes);
  const now = useNow();

  const status = useExchangeStatus();
  const connected = status.data ? status.data.connected : null;
  const account = useAccount(connected === true);

  const best = opportunities[0];
  const live = freshQuotes(quotes, now).length;
  const binanceRtt = quotes.find((q) => q.exchange === 'binance')?.rttMs ?? null;

  const binance = account.data?.byExchange.find((b) => b.exchange === 'binance');
  const assets = binance ? Object.values(binance.balances).filter((b) => b.total > 0).length : 0;
  const unvalued = binance?.unvaluedAssets?.length ?? 0;

  return (
    <>
      <PageHeader title="Overview" description="Market state and your Binance account at a glance." />

      <div className={styles.kpis}>
        <Kpi
          label="Best net spread"
          value={best ? fmtPct(best.netPct) : '-'}
          tone={best ? (best.netPct > 0 ? 'buy' : best.netPct < 0 ? 'sell' : undefined) : undefined}
          sub={best ? `${exchangeLabel(best.buyExchange)} to ${exchangeLabel(best.sellExchange)}` : 'Collecting quotes'}
        />
        <Kpi label="Live venues" value={`${live} / ${EXCHANGE_ORDER.length}`} sub="Quotes under 6 seconds old" />
        <Kpi
          label="Account value"
          value={
            connected === false ? 'Not connected' : account.data ? fmtMoney(account.data.totalValue) : '-'
          }
          sub={
            connected === false ? (
              <Link href="/settings">Open Settings</Link>
            ) : account.data ? (
              `${assets} assets, ${unvalued} unvalued`
            ) : undefined
          }
        />
        <Kpi
          label="Binance latency"
          value={binanceRtt !== null ? fmtMs(binanceRtt) : '-'}
          sub="Order-path round trip"
        />
      </div>

      <div className={styles.stack}>
        <BestRoute />
        <ArbOpportunities limit={5} />
        <QuotesMatrix />
      </div>
    </>
  );
}
