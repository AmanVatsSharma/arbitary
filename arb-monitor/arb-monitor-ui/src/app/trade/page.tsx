'use client';

import { useState } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { ExchangePicker } from '../../components/trade/ExchangePicker';
import { Fills } from '../../components/trade/Fills';
import { OpenOrders } from '../../components/trade/OpenOrders';
import { OrderTicket } from '../../components/trade/OrderTicket';
import styles from '../../components/trade/trade.module.css';
import { PageHeader } from '../../components/ui';
import { useAccount } from '../../hooks/useAccount';
import { useExchangeStatuses } from '../../hooks/useExchangeStatus';
import { useFills } from '../../hooks/useFills';
import { useLimits } from '../../hooks/useLimits';
import { useOpenOrders } from '../../hooks/useOpenOrders';
import { useUsage } from '../../hooks/useUsage';
import { exchangeLabel } from '../../lib/exchange-meta';
import { pickExchange } from '../../lib/exchange-ui';

export default function TradePage() {
  const statuses = useExchangeStatuses();
  const [choice, setChoice] = useState<ExchangeType | null>(null);
  // The chosen exchange if it can trade, else the first that can; Binance until the statuses have loaded.
  const exchange = pickExchange(statuses.data ?? null, choice);
  const current = statuses.data?.find((s) => s.exchange === exchange);
  // null until the status has loaded, so the ticket never flashes "not connected" or enabled by guesswork.
  const connected = current ? current.connected : null;
  const ordersEnabled = current ? current.ordersEnabled : null;

  const limits = useLimits();
  const usage = useUsage();
  const account = useAccount(statuses.data ? statuses.data.some((s) => s.connected) : false);
  const orders = useOpenOrders(connected === true && ordersEnabled === true, exchange);
  const fills = useFills();

  const refreshAfterOrder = () => {
    void orders.refresh();
    void fills.refresh();
    void usage.refresh();
    void account.refresh();
  };

  return (
    <>
      <PageHeader title="Trade" description={`Place real spot orders on your connected ${exchangeLabel(exchange)} account.`} />
      <ExchangePicker statuses={statuses.data ?? null} value={exchange} onChange={setChoice} />
      <div className={styles.layout}>
        <div>
          <OrderTicket
            exchange={exchange}
            connected={connected}
            ordersEnabled={ordersEnabled}
            limits={limits.data}
            usage={usage.data}
            account={account.data}
            onPlaced={refreshAfterOrder}
          />
        </div>
        <div className={styles.right}>
          <OpenOrders
            exchange={exchange}
            connected={connected === true && ordersEnabled === true ? true : connected === false ? false : null}
            resource={orders}
            onChanged={refreshAfterOrder}
          />
          <Fills resource={fills} />
        </div>
      </div>
    </>
  );
}
