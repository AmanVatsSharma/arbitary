'use client';

import { Fills } from '../../components/trade/Fills';
import { OpenOrders } from '../../components/trade/OpenOrders';
import { OrderTicket } from '../../components/trade/OrderTicket';
import styles from '../../components/trade/trade.module.css';
import { PageHeader } from '../../components/ui';
import { useAccount } from '../../hooks/useAccount';
import { useExchangeStatus } from '../../hooks/useExchangeStatus';
import { useFills } from '../../hooks/useFills';
import { useLimits } from '../../hooks/useLimits';
import { useOpenOrders } from '../../hooks/useOpenOrders';
import { useUsage } from '../../hooks/useUsage';

export default function TradePage() {
  const status = useExchangeStatus();
  // null until the status has loaded, so the ticket never flashes "not connected" or enabled by guesswork.
  const connected = status.data ? status.data.connected : null;

  const limits = useLimits();
  const usage = useUsage();
  const account = useAccount(connected === true);
  const orders = useOpenOrders(connected === true);
  const fills = useFills();

  const refreshAfterOrder = () => {
    void orders.refresh();
    void fills.refresh();
    void usage.refresh();
    void account.refresh();
  };

  return (
    <>
      <PageHeader title="Trade" description="Place real spot orders on your connected Binance account." />
      <div className={styles.layout}>
        <div>
          <OrderTicket
            connected={connected}
            limits={limits.data}
            usage={usage.data}
            account={account.data}
            onPlaced={refreshAfterOrder}
          />
        </div>
        <div className={styles.right}>
          <OpenOrders connected={connected} resource={orders} onChanged={refreshAfterOrder} />
          <Fills resource={fills} />
        </div>
      </div>
    </>
  );
}
