'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import type { PortfolioSummary } from '../../hooks/useAccount';
import type { OrderLimits } from '../../hooks/useLimits';
import { useInstrument } from '../../hooks/useInstruments';
import { useNow } from '../../hooks/useNow';
import type { Usage } from '../../hooks/useUsage';
import { ApiError, apiFetch } from '../../lib/api';
import { describeError, isOutcomeUncertain } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal, fmtMoney, fmtMoneyWhole } from '../../lib/format';
import { fmtBps, fmtInstrumentPrice, instrumentLiquidity, instrumentPrice } from '../../lib/instruments';
import { checkTicket, quickSize } from '../../lib/order-math';
import { referencePrice } from '../../lib/reference-price';
import { useDashboardState } from '../../lib/stream-store';
import { flowReducer, initialFlow, type PlacedOrder } from '../../lib/ticket-flow';
import { pushToast } from '../../lib/toast-store';
import { Badge, Button, EmptyState, Field, Input, Panel, SegmentedControl, Skeleton } from '../ui';
import { Plug, TriangleAlert } from '../ui/icons';
import { OrderResult } from './OrderResult';
import { ReviewDialog, type ReviewedOrder } from './ReviewDialog';
import styles from './trade.module.css';

const SIDES = [
  { value: 'buy', label: 'Buy', tone: 'buy' },
  { value: 'sell', label: 'Sell', tone: 'sell' },
] as const;
const TYPES = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit' },
] as const;

export interface OrderTicketProps {
  /** The exchange this ticket places orders on. */
  exchange: ExchangeType;
  /** The market being traded (for example ETHUSDT), chosen once for the whole Trade page. */
  symbol: string;
  /** null while the connection status is still loading. */
  connected: boolean | null;
  /** Whether the server has orders switched on for this exchange; null while loading. */
  ordersEnabled: boolean | null;
  limits: OrderLimits | null;
  usage: Usage | null;
  account: PortfolioSummary | null;
  /** Called after every placement attempt so orders, fills, usage and balances refresh. */
  onPlaced: () => void;
  /**
   * Values handed to the ticket from elsewhere (a two-leg result's closing order, a click on the chart or the order
   * book). Only the fields present are filled in, `type` defaults to market, and the order still needs the usual review.
   */
  prefill?: { nonce: number; side?: 'buy' | 'sell'; sizeText?: string; type?: 'market' | 'limit'; priceText?: string } | null;
}

export function OrderTicket({ exchange, symbol, connected, ordersEnabled, limits, usage, account, onPlaced, prefill }: OrderTicketProps) {
  const label = exchangeLabel(exchange);
  const quotes = useDashboardState((s) => s.quotes);
  const arbBaseSymbol = useDashboardState((s) => s.arbBaseSymbol);
  const now = useNow();

  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [type, setType] = useState<'market' | 'limit'>('market');
  const [sizeText, setSizeText] = useState('');
  const [priceText, setPriceText] = useState('');
  const [flow, dispatch] = useReducer(flowReducer, initialFlow);
  const [reviewed, setReviewed] = useState<ReviewedOrder | null>(null);
  const inFlight = useRef(false);

  // A closing order from a two-leg result arrives pre-filled; the user still reviews and confirms it like any order.
  const focusPrice = useRef(false);
  useEffect(() => {
    if (!prefill) return;
    if (prefill.side) setSide(prefill.side);
    if (prefill.sizeText !== undefined) setSizeText(prefill.sizeText);
    setType(prefill.type ?? 'market');
    if (prefill.priceText !== undefined) {
      setPriceText(prefill.priceText);
      focusPrice.current = true;
    }
    dispatch({ type: 'reset' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill?.nonce]);
  // After a price arrives from the chart or the order book, put the cursor where the user will check it.
  useEffect(() => {
    if (!focusPrice.current || type !== 'limit') return;
    focusPrice.current = false;
    const el = document.getElementById('ticket-price');
    el?.focus();
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [type, prefill?.nonce]);

  const trackedSymbol = arbBaseSymbol ? arbBaseSymbol.replace('/', '') : null;
  const baseAsset = symbol.replace(/USDT$/, '');

  // The live stream prices its own symbol (as the server does first); every other symbol is priced from the
  // per-symbol snapshot, and only that path is subject to the thin-market rule, exactly as on the server.
  const instrument = useInstrument(exchange, symbol);
  const streamPrice = symbol === trackedSymbol ? referencePrice(quotes, exchange, side, now) : null;
  const snapshotPrice = instrumentPrice(instrument.info, side, instrument.sincePollMs());
  const reference = streamPrice ?? snapshotPrice;
  const liquidity = streamPrice ? undefined : instrumentLiquidity(instrument.info);

  const check = checkTicket(
    { side, type, symbol, sizeText, priceText },
    {
      limits,
      spentTodayUsd: usage ? usage.spentTodayUsd : null,
      referencePrice: reference ? reference.price : null,
      connected: connected === true && ordersEnabled === true,
      exchangeLabel: label,
      listed: instrument.listed,
      liquidity,
    },
  );
  const problems = [
    ...check.problems,
    ...(limits ? [] : ['Order limits have not loaded yet.']),
    ...(symbol === '' ? ['Choose a symbol above.'] : []),
  ];
  const canReview = problems.length === 0 && symbol !== '' && check.size !== null;

  const current = account?.byExchange.find((b) => b.exchange === exchange);
  const spendAsset = side === 'buy' ? 'USDT' : baseAsset;
  const available = current?.balances[spendAsset]?.free;

  function openReview() {
    if (!canReview || check.size === null) return;
    setReviewed({
      exchange,
      symbol,
      side,
      type,
      size: check.size,
      price: type === 'limit' ? check.price : null,
      estimatedValueUsd: check.notionalUsd,
    });
    dispatch({ type: 'review' });
  }

  function cancelReview() {
    dispatch({ type: 'cancel' });
    setReviewed(null);
  }

  /** The only call to /api/trades/place in the UI. It sends the frozen values the user reviewed. */
  async function placeReviewedOrder() {
    if (flow.step !== 'review' || !reviewed || inFlight.current) return;
    inFlight.current = true;
    dispatch({ type: 'confirm' });
    const payload = {
      exchange: reviewed.exchange,
      symbol: reviewed.symbol,
      side: reviewed.side,
      type: reviewed.type,
      size: reviewed.size,
      ...(reviewed.type === 'limit' && reviewed.price !== null ? { price: reviewed.price } : {}),
    };
    try {
      const order = await apiFetch<PlacedOrder>('/api/trades/place', { method: 'POST', json: payload });
      dispatch({ type: 'succeeded', order });
      setSizeText('');
      setPriceText('');
      pushToast({ kind: 'success', title: `Order accepted by ${exchangeLabel(reviewed.exchange)}` });
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Could not reach the server.');
      dispatch({ type: 'failed', error });
      const shown = describeError(error);
      const uncertain = isOutcomeUncertain(error);
      pushToast(
        {
          kind: uncertain ? 'warning' : shown.severity,
          title: uncertain ? 'Order status unknown' : shown.title,
          detail: uncertain ? `Check ${exchangeLabel(reviewed.exchange)} before placing another order.` : shown.detail,
        },
        uncertain ? 0 : 6000,
      );
    } finally {
      inFlight.current = false;
      setReviewed(null);
      onPlaced();
    }
  }

  function resetFlow() {
    dispatch({ type: 'reset' });
    setReviewed(null);
  }

  let body: React.ReactNode;
  if (connected === null) {
    body = (
      <div aria-busy="true" style={{ display: 'grid', gap: 12 }}>
        <Skeleton height={32} />
        <Skeleton height={32} />
        <Skeleton height={32} />
      </div>
    );
  } else if (!connected) {
    body = (
      <EmptyState
        icon={Plug}
        title={`Connect ${label} to trade`}
        detail={`Add your ${label} API key in Settings. Orders are sent to your own ${label} account.`}
        action={{ label: 'Open Settings', href: '/settings' }}
      />
    );
  } else if (ordersEnabled === false) {
    body = (
      <EmptyState
        icon={Plug}
        title={`Orders on ${label} are switched off`}
        detail={`Your ${label} balances can be read, but the server owner has not switched on orders for ${label} yet.`}
      />
    );
  } else if (flow.step === 'result') {
    body = <OrderResult exchange={exchange} flow={flow} onReset={resetFlow} />;
  } else {
    body = (
      <form
        className={styles.ticketForm}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          openReview();
        }}
      >
        <div className={styles.symbolLine}>
          <span className={styles.fieldLabel}>Market</span>
          <strong className="num">{symbol || 'none chosen'}</strong>
        </div>

        <div>
          <span className={styles.fieldLabel}>Side</span>
          <SegmentedControl ariaLabel="Side" value={side} onChange={setSide} options={[...SIDES]} />
        </div>
        <div>
          <span className={styles.fieldLabel}>Type</span>
          <SegmentedControl ariaLabel="Order type" value={type} onChange={setType} options={[...TYPES]} />
        </div>

        <Field label={`Size (${baseAsset || 'base asset'})`} htmlFor="ticket-size">
          <Input
            id="ticket-size"
            numeric
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={sizeText}
            onChange={(e) => setSizeText(e.target.value)}
          />
        </Field>
        <div className={styles.quickSizes} role="group" aria-label="Fill the size from your balance">
          {[25, 50, 75, 100].map((pct) => {
            const size = quickSize(pct, side, available, side === 'buy' ? (type === 'limit' ? check.price : (reference?.price ?? null)) : null);
            return (
              <button key={pct} type="button" className={styles.quickSize} disabled={size === null} onClick={() => size !== null && setSizeText(size)} title={size === null ? 'Needs a balance and a price' : `${pct}% of your available ${spendAsset}`}>
                {pct}%
              </button>
            );
          })}
        </div>

        {type === 'limit' && (
          <Field label="Limit price (USDT)" htmlFor="ticket-price">
            <Input
              id="ticket-price"
              numeric
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
            />
          </Field>
        )}

        <div className={styles.estimate}>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Estimated value</span>
            <span className={`${styles.rowValue} ${styles.rowValueStrong} num`}>
              {check.notionalUsd !== null ? fmtMoney(check.notionalUsd) : 'Unavailable'}
            </span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>{side === 'buy' ? `${label} best ask` : `${label} best bid`}</span>
            <span className={`${styles.rowValue} num`}>
              {reference
                ? `${fmtInstrumentPrice(reference.price)} (${Math.round(reference.ageMs / 1000)}s old)`
                : instrument.listed === false
                  ? 'Not listed'
                  : instrument.error?.code === 'catalog_unavailable'
                    ? 'Prices unavailable'
                    : 'Waiting for a live price'}
            </span>
          </div>
          {instrument.info && (
            <>
              <div className={styles.row}>
                <span className={styles.rowLabel}>Spread</span>
                <span className={`${styles.rowValue} num`}>{fmtBps(instrument.info.spreadBps)}</span>
              </div>
              <div className={styles.row}>
                <span className={styles.rowLabel}>24h volume</span>
                <span className={`${styles.rowValue} num`}>
                  {instrument.info.volume24hUsd !== null ? fmtMoneyWhole(instrument.info.volume24hUsd) : '-'}
                </span>
              </div>
            </>
          )}
          {limits && (
            <div className={styles.row}>
              <span className={styles.rowLabel}>Per-order limit</span>
              <span className={`${styles.rowValue} num`}>
                {check.notionalUsd !== null ? fmtMoney(check.notionalUsd) : '-'} of {fmtMoney(limits.maxOrderUsd)}
              </span>
            </div>
          )}
          {limits && usage && (
            <div className={styles.row}>
              <span className={styles.rowLabel}>Used today</span>
              <span className={`${styles.rowValue} num`}>
                {fmtMoney(usage.spentTodayUsd)} of {fmtMoney(limits.maxDailyUsd)}
              </span>
            </div>
          )}
          {available !== undefined && (
            <div className={styles.row}>
              <span className={styles.rowLabel}>Available {spendAsset}</span>
              <span className={`${styles.rowValue} num`}>{fmtDecimal(available)}</span>
            </div>
          )}
        </div>

        {problems.length > 0 && (
          <ul className={styles.problems} aria-label="Why this order cannot be reviewed yet">
            {problems.map((p) => (
              <li key={p} className={styles.problem}>
                <TriangleAlert size={14} aria-hidden />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        )}
        {check.warnings.length > 0 && (
          <ul className={styles.notes}>
            {check.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}

        <div className={styles.submitRow}>
          <Button type="submit" variant="primary" disabled={!canReview}>
            Review order
          </Button>
        </div>
      </form>
    );
  }

  return (
    <>
      <Panel title="Order ticket" actions={<Badge tone="warn">{`Real order, ${label}`}</Badge>}>
        {body}
      </Panel>
      <ReviewDialog
        open={flow.step === 'review' || flow.step === 'submitting'}
        submitting={flow.step === 'submitting'}
        order={reviewed}
        onCancel={cancelReview}
        onConfirm={placeReviewedOrder}
      />
    </>
  );
}
