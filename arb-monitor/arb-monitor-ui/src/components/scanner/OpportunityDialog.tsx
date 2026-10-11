'use client';

import Link from 'next/link';
import type { ScanOpportunity, ScannerStatus, TraderSettings } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoney, fmtMoneyWhole, fmtSignedMoney } from '../../lib/format';
import { fmtInstrumentPrice } from '../../lib/instruments';
import { flagLabel, fmtBps } from '../../lib/scanner-format';
import { buildTradeHref } from '../../lib/trade-params';
import { Badge, Button, Dialog } from '../ui';
import styles from './scanner.module.css';

/**
 * One gap in detail: the prices, the arithmetic from the gap to the gap after fees (so no number is a mystery), what the
 * order books say about size and profit, why it carries a warning, and the shortcuts to chart it or to take it off
 * (or restrict the trader to it).
 */
export function OpportunityDialog({
  opp,
  status,
  trader,
  busy,
  onClose,
  onBlock,
  onAllowOnly,
}: {
  opp: ScanOpportunity | null;
  status: ScannerStatus | null;
  trader: TraderSettings | null;
  busy: boolean;
  onClose: () => void;
  onBlock: (symbol: string) => void;
  onAllowOnly: (symbol: string) => void;
}) {
  const fees = status?.feeBps ?? null;
  const buyFee = opp && fees ? fees[opp.buyExchange] : null;
  const sellFee = opp && fees ? fees[opp.sellExchange] : null;
  // The sell fee is a share of the sale, so in basis points of the BUY price it is a little more than its nominal rate.
  const sellFeeOnBuy = opp && sellFee !== null ? (sellFee * opp.sellBid) / opp.buyAsk : null;
  const blocked = !!opp && !!trader && trader.blockSymbols.includes(opp.symbol);

  return (
    <Dialog
      open={opp !== null}
      title={opp ? `${opp.symbol}: buy on ${exchangeLabel(opp.buyExchange)}, sell on ${exchangeLabel(opp.sellExchange)}` : ''}
      onClose={onClose}
      footer={
        opp ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button variant="secondary" disabled={busy || blocked} onClick={() => onBlock(opp.symbol)}>
              {blocked ? 'Already blocked' : 'Never trade this pair'}
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => onAllowOnly(opp.symbol)}>
              Trade only this pair
            </Button>
          </>
        ) : undefined
      }
    >
      {opp && (
        <div className={styles.detail}>
          <dl className={styles.detailRows}>
            <div>
              <dt>Buy at (ask on {exchangeLabel(opp.buyExchange)})</dt>
              <dd className="num">{fmtInstrumentPrice(opp.buyAsk)}</dd>
            </div>
            <div>
              <dt>Sell at (bid on {exchangeLabel(opp.sellExchange)})</dt>
              <dd className="num">{fmtInstrumentPrice(opp.sellBid)}</dd>
            </div>
            <div>
              <dt>Price gap</dt>
              <dd className="num">{fmtBps(opp.grossBps)}</dd>
            </div>
            <div>
              <dt>Fee to buy ({exchangeLabel(opp.buyExchange)} taker)</dt>
              <dd className="num">{buyFee === null ? '-' : `-${buyFee.toFixed(1)} bps`}</dd>
            </div>
            <div>
              <dt>Fee to sell ({exchangeLabel(opp.sellExchange)} taker)</dt>
              <dd className="num">{sellFeeOnBuy === null ? '-' : `-${sellFeeOnBuy.toFixed(1)} bps`}</dd>
            </div>
            <div className={styles.detailTotal}>
              <dt>Left after fees</dt>
              <dd className={`num ${opp.netBps > 0 ? 'buy' : 'sell'}`}>{fmtBps(opp.netBps)}</dd>
            </div>
          </dl>

          {opp.sizing ? (
            <div className={styles.detailBlock}>
              <h3>What the order books allow</h3>
              <p>
                Buying {opp.sizing.qty.toLocaleString('en-US', { maximumFractionDigits: 6 })} {opp.base} costs about {fmtMoneyWhole(opp.sizing.notionalUsd)}
                {opp.sizing.cappedByLimit ? ' (the per-order cap stopped it there)' : ''}, at an average {fmtInstrumentPrice(opp.sizing.avgBuy)}, and sells at an average {fmtInstrumentPrice(opp.sizing.avgSell)}. After both fees that is{' '}
                <strong className={opp.sizing.netProfitUsd > 0 ? 'buy' : 'sell'}>{fmtSignedMoney(opp.sizing.netProfitUsd)}</strong>.
              </p>
            </div>
          ) : (
            <p className={styles.detailMuted}>The order books have not been read for this gap (only the profitable ones are), so there is no size or profit yet.</p>
          )}

          <p className={styles.detailMuted}>
            24h volume: {opp.buyVolume24hUsd === null ? 'unknown' : fmtMoney(opp.buyVolume24hUsd)} on {exchangeLabel(opp.buyExchange)}, {opp.sellVolume24hUsd === null ? 'unknown' : fmtMoney(opp.sellVolume24hUsd)} on{' '}
            {exchangeLabel(opp.sellExchange)}. Prices are {(opp.worstAgeMs / 1000).toFixed(1)} s old.
          </p>

          {opp.flags.length > 0 && (
            <ul className={styles.detailFlags}>
              {opp.flags.map((f) => (
                <li key={f}>
                  <Badge tone="warn">warning</Badge> {flagLabel(f)}
                </li>
              ))}
            </ul>
          )}

          <p className={styles.detailLinks}>
            <Link href={buildTradeHref(opp.buyExchange, opp.symbol)}>Chart on {exchangeLabel(opp.buyExchange)}</Link>
            <Link href={buildTradeHref(opp.sellExchange, opp.symbol)}>Chart on {exchangeLabel(opp.sellExchange)}</Link>
          </p>
        </div>
      )}
    </Dialog>
  );
}
