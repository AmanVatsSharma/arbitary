'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { useAccount } from '../../hooks/useAccount';
import { useExchangeStatuses } from '../../hooks/useExchangeStatus';
import { useFills } from '../../hooks/useFills';
import { useLimits } from '../../hooks/useLimits';
import { useOpenOrders } from '../../hooks/useOpenOrders';
import { useUsage } from '../../hooks/useUsage';
import { exchangeLabel } from '../../lib/exchange-meta';
import { pickExchange } from '../../lib/exchange-ui';
import { useDashboardState } from '../../lib/stream-store';
import { buildTradeHref, parseTradeParams } from '../../lib/trade-params';
import { TradeChart, type ChartFill, type ChartOrder } from '../chart/TradeChart';
import { SymbolPicker } from '../symbols/SymbolPicker';
import { PageHeader, SegmentedControl } from '../ui';
import { ExchangePicker } from './ExchangePicker';
import { Fills } from './Fills';
import { MarketStats } from './MarketStats';
import { OpenOrders } from './OpenOrders';
import { OrderBook } from './OrderBook';
import { OrderTicket } from './OrderTicket';
import { PairTicket } from './PairTicket';
import { TradesTape } from './TradesTape';
import styles from './trade.module.css';

/** The symbol shown when the address names none and the live stream has not said which one it tracks yet. */
const FALLBACK_SYMBOL = 'BTCUSDT';

type Prefill = { nonce: number; side?: 'buy' | 'sell'; sizeText?: string; type?: 'market' | 'limit'; priceText?: string };

/**
 * The trading terminal: pick any USDT pair on any exchange once, and trade it from a full-width chart with the order
 * book, the latest trades and the ticket around it. Clicking a price on the chart or in the book fills the ticket for
 * review; nothing is sent from them. The market lives in the address (`/trade?exchange=okx&symbol=ETHUSDT`).
 */
export function TradeClient() {
  const search = useSearchParams();
  const [fromAddress] = useState(() => parseTradeParams(search?.toString() ?? ''));
  const statuses = useExchangeStatuses();
  const [choice, setChoice] = useState<ExchangeType | null>(fromAddress.exchange);
  const [symbolChoice, setSymbolChoice] = useState<string | null>(fromAddress.symbol);
  const [mode, setMode] = useState<'single' | 'pair'>('single');
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [cancelRequest, setCancelRequest] = useState<{ nonce: number; id: string } | null>(null);
  const tracked = useDashboardState((s) => s.arbBaseSymbol);

  // The chosen exchange if it can trade, else the first that can; Binance until the statuses have loaded.
  const exchange = pickExchange(statuses.data ?? null, choice);
  const symbol = symbolChoice ?? (tracked ? tracked.replace('/', '') : FALLBACK_SYMBOL);
  const current = statuses.data?.find((s) => s.exchange === exchange);
  // null until the status has loaded, so the ticket never flashes "not connected" or enabled by guesswork.
  const connected = current ? current.connected : null;
  const ordersEnabled = current ? current.ordersEnabled : null;

  const limits = useLimits();
  const usage = useUsage();
  const account = useAccount(statuses.data ? statuses.data.some((s) => s.connected) : false);
  const orders = useOpenOrders(connected === true && ordersEnabled === true, exchange);
  const fills = useFills();

  // Keep the address in step with what is on screen, without adding history entries.
  useEffect(() => {
    const href = buildTradeHref(exchange, symbol);
    if (window.location.pathname + window.location.search !== href) window.history.replaceState(null, '', href);
  }, [exchange, symbol]);

  // What the chart draws of the account: this market's open orders and fills only.
  const chartOrders = useMemo<ChartOrder[]>(
    () =>
      (orders.data ?? [])
        .filter((o) => o.symbol === symbol && typeof o.price === 'number' && o.price > 0)
        .map((o) => ({ id: o.id, side: o.side, price: o.price as number, size: Math.max(0, o.size - o.filledSize) })),
    [orders.data, symbol],
  );
  const chartFills = useMemo<ChartFill[]>(
    () =>
      (fills.data ?? [])
        .filter((f) => f.exchange === exchange && f.symbol === symbol)
        .map((f) => ({ t: Date.parse(f.timestamp), side: f.side }))
        .filter((f) => Number.isFinite(f.t)),
    [fills.data, exchange, symbol],
  );

  const refreshAfterOrder = () => {
    void orders.refresh();
    void fills.refresh();
    void usage.refresh();
    void account.refresh();
  };

  /** A two-leg result left something over: open the single ticket on that exchange and market with the closing order filled in. */
  const closeExposure = (close: { exchange: string; side: 'buy' | 'sell'; size: number; symbol: string }) => {
    setChoice(close.exchange as ExchangeType);
    setSymbolChoice(close.symbol);
    setPrefill({ nonce: Date.now(), side: close.side, sizeText: String(close.size) });
    setMode('single');
  };

  /** A price picked on the chart or in the order book: the single ticket gets it as a limit price, to be reviewed as usual. */
  const pickPrice = (pick: { side?: 'buy' | 'sell'; price: number }) => {
    setMode('single');
    setPrefill({ nonce: Date.now(), side: pick.side, type: 'limit', priceText: String(pick.price) });
  };

  return (
    <>
      <PageHeader
        title="Trade"
        description={
          mode === 'single'
            ? `Search any USDT pair, watch its chart, and place real spot orders on your connected ${exchangeLabel(exchange)} account.`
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

      <div className={styles.marketBar}>
        <ExchangePicker
          statuses={statuses.data ?? null}
          value={exchange}
          onChange={setChoice}
          label={mode === 'single' ? 'Exchange' : 'Symbols and chart from'}
        />
        <div className={styles.marketPick}>
          <SymbolPicker exchange={exchange} value={symbol} onChange={setSymbolChoice} id="market-symbol" label="Market" />
        </div>
      </div>

      <MarketStats exchange={exchange} symbol={symbol} />

      <div className={styles.chartFull}>
        <TradeChart
          exchange={exchange}
          symbol={symbol}
          orders={chartOrders}
          fills={chartFills}
          onPickOrder={pickPrice}
          onCancelOrder={(id) => setCancelRequest({ nonce: Date.now(), id })}
        />
      </div>

      <div className={styles.lowerTerminal}>
        <div className={styles.lowerCol}>
          {mode === 'single' ? (
            <OrderTicket
              exchange={exchange}
              symbol={symbol}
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
              symbol={symbol}
              statuses={statuses.data ?? null}
              limits={limits.data}
              account={account.data}
              onDone={refreshAfterOrder}
              onCloseExposure={closeExposure}
            />
          )}
        </div>
        <div className={styles.lowerCol}>
          <OrderBook exchange={exchange} symbol={symbol} onPickPrice={(price) => pickPrice({ price })} />
        </div>
        <div className={styles.lowerCol}>
          <TradesTape exchange={exchange} symbol={symbol} />
        </div>
      </div>

      <div className={mode === 'single' ? styles.lowerGrid : styles.lowerGridOne}>
        {mode === 'single' && (
          <OpenOrders
            exchange={exchange}
            connected={connected === true && ordersEnabled === true ? true : connected === false ? false : null}
            resource={orders}
            onChanged={refreshAfterOrder}
            cancelRequest={cancelRequest}
          />
        )}
        <Fills resource={fills} />
      </div>
    </>
  );
}
