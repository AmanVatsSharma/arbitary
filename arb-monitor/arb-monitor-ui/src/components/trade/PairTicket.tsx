'use client';

import { useRef, useState } from 'react';
import type { ExchangeType, PairPolicy, PairResult } from '@arb-monitor/shared-types';
import type { PortfolioSummary } from '../../hooks/useAccount';
import type { ExchangeStatus } from '../../hooks/useExchangeStatus';
import { useInstrument } from '../../hooks/useInstruments';
import type { OrderLimits } from '../../hooks/useLimits';
import { useNow } from '../../hooks/useNow';
import { ApiError, apiFetch } from '../../lib/api';
import { describeError, isOutcomeUncertain } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal, fmtMoney, fmtSignedMoney } from '../../lib/format';
import { fmtInstrumentPrice, instrumentLiquidity, instrumentPrice } from '../../lib/instruments';
import { thinMarketProblems } from '../../lib/order-math';
import { defaultPair, pairBody, pairPreviewFromPrices, pairProblems, POLICY_OPTIONS, tradableExchanges, type PairForm } from '../../lib/pair-ui';
import { referencePrice } from '../../lib/reference-price';
import { useDashboardState } from '../../lib/stream-store';
import { pushToast } from '../../lib/toast-store';
import { Badge, Button, Dialog, EmptyState, Field, Input, Panel, SegmentedControl, Select, Skeleton } from '../ui';
import { Plug, TriangleAlert } from '../ui/icons';
import { PairResultView } from './PairResultView';
import styles from './trade.module.css';

type Step = 'form' | 'review' | 'submitting' | 'result';

export interface PairTicketProps {
  /** The market being traded (for example ETHUSDT), chosen once for the whole Trade page. */
  symbol: string;
  statuses: ExchangeStatus[] | null;
  limits: OrderLimits | null;
  account: PortfolioSummary | null;
  /** Called after every attempt so balances, orders and fills refresh. */
  onDone: () => void;
  /** Hands the closing order of an exposure to the single-order ticket, where it goes through the usual review. */
  onCloseExposure: (close: { exchange: string; side: 'buy' | 'sell'; size: number; symbol: string }) => void;
}

/**
 * Buy on one exchange and sell on another, as two real market orders. The ticket shows the expected result after
 * both fees from live prices, asks what to do if only one leg fills, and sends everything only after review.
 * **The only call to /api/execution/pair in the UI is `place` below**, with the values frozen when review opened.
 */
export function PairTicket({ symbol, statuses, limits, account, onDone, onCloseExposure }: PairTicketProps) {
  const quotes = useDashboardState((s) => s.quotes);
  const arbBaseSymbol = useDashboardState((s) => s.arbBaseSymbol);
  const now = useNow();

  const tradable = tradableExchanges(statuses);
  const start = defaultPair(tradable);
  const [buyChoice, setBuyChoice] = useState<ExchangeType | null>(null);
  const [sellChoice, setSellChoice] = useState<ExchangeType | null>(null);
  const buy: ExchangeType = buyChoice && tradable.includes(buyChoice) ? buyChoice : (start?.buy ?? 'binance');
  const sell: ExchangeType =
    sellChoice && tradable.includes(sellChoice) && sellChoice !== buy ? sellChoice : (tradable.find((e) => e !== buy) ?? 'okx');

  const tracked = arbBaseSymbol ? arbBaseSymbol.replace('/', '') : null;
  const baseAsset = symbol.replace(/USDT$/, '');

  const [sizeText, setSizeText] = useState('');
  const size = Number(sizeText.replace(',', '.'));
  const [policy, setPolicy] = useState<PairPolicy>('show');
  const [firstLeg, setFirstLeg] = useState<'buy' | 'sell'>('buy');
  const [accept, setAccept] = useState(false);

  const [step, setStep] = useState<Step>('form');
  const [frozen, setFrozen] = useState<PairForm | null>(null);
  const [outcome, setOutcome] = useState<{ pair: PairResult | null; error: ApiError | null }>({ pair: null, error: null });
  const inFlight = useRef(false);

  // Each leg is priced like a single order: the live stream for its own symbol, the per-symbol snapshot otherwise,
  // and only a snapshot price is subject to the thin-market rule (both legs are market orders).
  const buyInstrument = useInstrument(buy, symbol);
  const sellInstrument = useInstrument(sell, symbol);
  const legOf = (exchange: ExchangeType, side: 'buy' | 'sell', inst: typeof buyInstrument) => {
    const live = symbol === tracked ? referencePrice(quotes, exchange, side, now) : null;
    const snapshot = live ? null : instrumentPrice(inst.info, side, inst.sincePollMs());
    return { price: (live ?? snapshot)?.price ?? null, liquidity: live ? undefined : instrumentLiquidity(inst.info) };
  };
  /** What to show in place of a price: honest about a list the server could not load, or a pair that is not listed. */
  const waitingText = (inst: typeof buyInstrument) =>
    inst.listed === false ? 'Not listed' : inst.error?.code === 'catalog_unavailable' ? 'Prices unavailable' : 'Waiting for a live price';
  const buyLeg = legOf(buy, 'buy', buyInstrument);
  const sellLeg = legOf(sell, 'sell', sellInstrument);
  const preview = pairPreviewFromPrices(buyLeg.price, sellLeg.price, buy, sell, size);
  const balanceOf = (ex: ExchangeType, asset: string): number | null => {
    const e = account?.byExchange.find((b) => b.exchange === ex);
    return e ? (e.balances[asset]?.free ?? 0) : null;
  };
  const problems = pairProblems({
    tradableCount: tradable.length, buy, sell, symbol, allowedSymbols: limits?.symbols ?? [], size, preview,
    allowAnySymbol: limits?.allowAnySymbol, listed: { buy: buyInstrument.listed, sell: sellInstrument.listed },
    maxOrderUsd: limits ? limits.maxOrderUsd : null, usdtOnBuy: balanceOf(buy, 'USDT'), baseOnSell: balanceOf(sell, baseAsset),
  });
  if (limits) {
    problems.push(
      ...thinMarketProblems(symbol, limits, buyLeg.liquidity).map((p) => `${exchangeLabel(buy)}: ${p}`),
      ...thinMarketProblems(symbol, limits, sellLeg.liquidity).map((p) => `${exchangeLabel(sell)}: ${p}`),
    );
  }
  if (symbol === '') problems.unshift('Choose a symbol above.');
  if (!limits) problems.unshift('Order limits have not loaded yet.');
  const loses = preview.ready && preview.netBps !== null && preview.netBps < 0;
  const canReview = problems.length === 0 && (!loses || accept);

  const form: PairForm = { buy, sell, symbol, size, policy, firstLeg, acceptNegativeEdge: loses && accept };

  function openReview() {
    if (!canReview) return;
    setFrozen(form);
    setStep('review');
  }

  async function place() {
    if (step !== 'review' || !frozen || inFlight.current) return;
    inFlight.current = true;
    setStep('submitting');
    try {
      const pair = await apiFetch<PairResult>('/api/execution/pair', { method: 'POST', json: pairBody(frozen) });
      setOutcome({ pair, error: null });
      setSizeText('');
      setAccept(false);
      pushToast(
        pair.outcome === 'filled_both'
          ? { kind: 'success', title: 'Both orders filled' }
          : { kind: 'warning', title: pair.outcome === 'none' ? 'Nothing was bought or sold' : 'Only part of it went through', detail: 'Open the result for what is left over.' },
        pair.outcome === 'filled_both' ? 6000 : 0,
      );
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Could not reach the server.');
      setOutcome({ pair: null, error });
      const shown = describeError(error);
      const unknown = isOutcomeUncertain(error);
      pushToast(
        { kind: unknown ? 'warning' : shown.severity, title: unknown ? 'Order status unknown' : shown.title, detail: unknown ? 'Check both exchanges before placing anything else.' : shown.detail },
        unknown ? 0 : 6000,
      );
    } finally {
      inFlight.current = false;
      setFrozen(null);
      setStep('result');
      onDone();
    }
  }

  const reset = () => {
    setOutcome({ pair: null, error: null });
    setStep('form');
  };

  const policyText = (p: PairPolicy, first: 'buy' | 'sell') =>
    p === 'show'
      ? 'If only one order goes through, you will be shown what is left over and offered the closing order.'
      : p === 'auto_close'
        ? 'If only one order goes through, a market order will immediately reverse it, without asking.'
        : `The ${first} order goes first; the other is sent only after it has filled.`;

  let body: React.ReactNode;
  if (statuses === null) {
    body = (
      <div aria-busy="true" style={{ display: 'grid', gap: 12 }}>
        <Skeleton height={32} />
        <Skeleton height={32} />
        <Skeleton height={32} />
      </div>
    );
  } else if (tradable.length < 2) {
    body = (
      <EmptyState
        icon={Plug}
        title="A two-leg order needs two exchanges"
        detail="Connect at least two exchanges whose orders are switched on, in Settings. You hold the USDT on one and the coin on the other, because nothing is moved between them."
        action={{ label: 'Open Settings', href: '/settings' }}
      />
    );
  } else if (step === 'result') {
    body = <PairResultView pair={outcome.pair} error={outcome.error} onReset={reset} onCloseExposure={onCloseExposure} />;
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
        <div className={styles.pairVenues}>
          <Field label="Buy on" htmlFor="pair-buy">
            <Select id="pair-buy" value={buy} onChange={(e) => setBuyChoice(e.target.value as ExchangeType)}>
              {tradable.map((x) => (
                <option key={x} value={x} disabled={x === sell}>
                  {exchangeLabel(x)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Sell on" htmlFor="pair-sell">
            <Select id="pair-sell" value={sell} onChange={(e) => setSellChoice(e.target.value as ExchangeType)}>
              {tradable.map((x) => (
                <option key={x} value={x} disabled={x === buy}>
                  {exchangeLabel(x)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className={styles.symbolLine}>
          <span className={styles.fieldLabel}>Market</span>
          <strong className="num">{symbol || 'none chosen'}</strong>
        </div>

        <Field label={`Size (${baseAsset || 'base asset'}), the same on both orders`} htmlFor="pair-size">
          <Input id="pair-size" numeric inputMode="decimal" autoComplete="off" placeholder="0.00" value={sizeText} onChange={(e) => setSizeText(e.target.value)} />
        </Field>

        <div className={styles.estimate}>
          <div className={styles.row}>
            <span className={styles.rowLabel}>{`Buy on ${exchangeLabel(buy)}, best ask`}</span>
            <span className={`${styles.rowValue} num`}>{preview.buyAsk !== null ? fmtInstrumentPrice(preview.buyAsk) : waitingText(buyInstrument)}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>{`Sell on ${exchangeLabel(sell)}, best bid`}</span>
            <span className={`${styles.rowValue} num`}>{preview.sellBid !== null ? fmtInstrumentPrice(preview.sellBid) : waitingText(sellInstrument)}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Gap before fees</span>
            <span className={`${styles.rowValue} num`}>{preview.grossUsd !== null ? `${fmtSignedMoney(preview.grossUsd)} (${preview.grossBps?.toFixed(2)} bps)` : 'Unavailable'}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Fees on both orders</span>
            <span className={`${styles.rowValue} num`}>{preview.feesUsd !== null ? fmtMoney(preview.feesUsd) : 'Unavailable'}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Expected result</span>
            <span
              className={`${styles.rowValue} ${styles.rowValueStrong} num ${preview.netUsd === null ? '' : preview.netUsd < 0 ? 'sell' : 'buy'}`}
            >
              {preview.netUsd !== null ? `${fmtSignedMoney(preview.netUsd)} (${preview.netBps?.toFixed(2)} bps)` : 'Unavailable'}
            </span>
          </div>
        </div>
        <p className={styles.fineprint}>
          Both are market orders, so the price you actually get can differ from these quotes. They are two separate orders on two exchanges, not one
          atomic trade: one can fill while the other does not.
        </p>

        <fieldset className={styles.policyList}>
          <legend className={styles.fieldLabel}>If only one order goes through</legend>
          {POLICY_OPTIONS.map((o) => (
            <label key={o.value} className={`${styles.policyItem} ${policy === o.value ? styles.policyItemOn : ''}`}>
              <input type="radio" name="pair-policy" value={o.value} checked={policy === o.value} onChange={() => setPolicy(o.value)} />
              <span>
                <span className={styles.policyTitle}>{o.label}</span>
                <span className={styles.policyText}>{o.description}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {policy === 'sequential' && (
          <div>
            <span className={styles.fieldLabel}>Send first</span>
            <SegmentedControl
              ariaLabel="Which order goes first"
              value={firstLeg}
              onChange={setFirstLeg}
              options={[
                { value: 'buy', label: `Buy on ${exchangeLabel(buy)}` },
                { value: 'sell', label: `Sell on ${exchangeLabel(sell)}` },
              ]}
            />
          </div>
        )}

        {loses && (
          <label className={styles.policyItem}>
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>
              <span className={styles.policyTitle}>I accept a loss</span>
              <span className={styles.policyText}>At these prices the result after fees is negative. The server refuses it unless you accept.</span>
            </span>
          </label>
        )}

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

        <div className={styles.submitRow}>
          <Button type="submit" variant="primary" disabled={!canReview}>
            Review two-leg order
          </Button>
        </div>
      </form>
    );
  }

  return (
    <>
      <Panel title="Two-leg order" actions={<Badge tone="warn">Two real orders</Badge>}>
        {body}
      </Panel>
      <Dialog
        open={(step === 'review' || step === 'submitting') && frozen !== null}
        title="Review two real orders"
        onClose={() => {
          if (step === 'review') {
            setFrozen(null);
            setStep('form');
          }
        }}
        dismissible={step !== 'submitting'}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setFrozen(null);
                setStep('form');
              }}
              disabled={step === 'submitting'}
            >
              Cancel
            </Button>
            <Button variant="primary" onClick={place} loading={step === 'submitting'} disabled={step === 'submitting'}>
              Place both orders
            </Button>
          </>
        }
      >
        {frozen && (
          <>
            <div className={styles.reviewRows}>
              <div className={styles.row}>
                <span className={styles.rowLabel}>Order 1</span>
                <span className={`${styles.rowValue} buy`}>{`Buy ${fmtDecimal(frozen.size)} ${frozen.symbol.replace(/USDT$/, '')} on ${exchangeLabel(frozen.buy)}`}</span>
              </div>
              <div className={styles.row}>
                <span className={styles.rowLabel}>Order 2</span>
                <span className={`${styles.rowValue} sell`}>{`Sell ${fmtDecimal(frozen.size)} ${frozen.symbol.replace(/USDT$/, '')} on ${exchangeLabel(frozen.sell)}`}</span>
              </div>
              <div className={styles.row}>
                <span className={styles.rowLabel}>Type</span>
                <span className={styles.rowValue}>Market, both</span>
              </div>
              <div className={styles.row}>
                <span className={styles.rowLabel}>Expected result</span>
                <span className={`${styles.rowValue} ${styles.rowValueStrong} num`}>
                  {preview.netUsd !== null ? `${fmtSignedMoney(preview.netUsd)} after fees` : 'Unavailable'}
                </span>
              </div>
            </div>
            <div className={styles.notice} role="note">
              <TriangleAlert size={16} aria-hidden />
              <span>
                These are real orders on two exchanges and cannot be undone. {policyText(frozen.policy, frozen.firstLeg)}
              </span>
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
