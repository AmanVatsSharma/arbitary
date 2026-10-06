'use client';

import { useState } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { ExchangePicker } from '../../components/trade/ExchangePicker';
import { Fills } from '../../components/trade/Fills';
import { OpenOrders } from '../../components/trade/OpenOrders';
import { OrderTicket } from '../../components/trade/OrderTicket';
import { PairTicket } from '../../components/trade/PairTicket';
import styles from '../../components/trade/trade.module.css';
import { PageHeader, SegmentedControl } from '../../components/ui';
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
  const [mode, setMode] = useState<'single' | 'pair'>('single');
  const [prefill, setPrefill] = useState<{ nonce: number; side: 'buy' | 'sell'; sizeText: string } | null>(null);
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

  /** A two-leg result left something over: open the single ticket on that exchange with the closing order filled in. */
  const closeExposure = (close: { exchange: string; side: 'buy' | 'sell'; size: number }) => {
    setChoice(close.exchange as ExchangeType);
    setPrefill({ nonce: Date.now(), side: close.side, sizeText: String(close.size) });
    setMode('single');
  };

  return (
    <>
      <PageHeader
        title="Trade"
        description={
          mode === 'single'
            ? `Place real spot orders on your connected ${exchangeLabel(exchange)} account.`
            : 'Buy on one exchange and sell on another, as two real orders.'
        }
        actions={
          <SegmentedControl
            ariaLabel="Kind of order"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'single', label: 'Single order' },
              { value: 'pair', label: 'Two-leg order' },
            ]}
          />
        }
      />
      {mode === 'single' && <ExchangePicker statuses={statuses.data ?? null} value={exchange} onChange={setChoice} />}
      <div className={styles.layout}>
        <div>
          {mode === 'single' ? (
            <OrderTicket
              exchange={exchange}
              connected={connected}
              ordersEnabled={ordersEnabled}
              limits={limits.data}
              usage={usage.data}
              account={account.data}
              onPlaced={refreshAfterOrder}
              prefill={prefill}
            />
          ) : (
            <PairTicket
              statuses={statuses.data ?? null}
              limits={limits.data}
              account={account.data}
              onDone={refreshAfterOrder}
              onCloseExposure={closeExposure}
            />
          )}
        </div>
        <div className={styles.right}>
          {mode === 'single' && (
            <OpenOrders
              exchange={exchange}
              connected={connected === true && ordersEnabled === true ? true : connected === false ? false : null}
              resource={orders}
              onChanged={refreshAfterOrder}
            />
          )}
          <Fills resource={fills} />
        </div>
      </div>
    </>
  );
}
