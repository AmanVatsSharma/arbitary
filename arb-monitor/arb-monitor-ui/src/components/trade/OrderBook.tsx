'use client';

import type { ExchangeType } from '@arb-monitor/shared-types';
import { useDepth } from '../../hooks/useMarketData';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal } from '../../lib/format';
import { fmtBps, fmtInstrumentPrice } from '../../lib/instruments';
import { InlineAlert, Panel, Skeleton } from '../ui';
import chart from '../chart/chart.module.css';

const LEVELS = 12;

/** Running total of the size from the best price outward. */
const cumulative = (levels: Array<[number, number]>): number[] => {
  let sum = 0;
  return levels.map(([, q]) => (sum += q));
};

/**
 * The order book of the market on screen: the best offers to sell above, the best bids to buy below, with depth bars
 * that grow with the running total. Clicking a price puts it in the ticket as a limit price (nothing is sent).
 */
export function OrderBook({ exchange, symbol, onPickPrice }: { exchange: ExchangeType; symbol: string; onPickPrice: (price: number) => void }) {
  const { data, error } = useDepth(exchange, symbol);
  const asks = (data?.asks ?? []).slice(0, LEVELS);
  const bids = (data?.bids ?? []).slice(0, LEVELS);
  const askCum = cumulative(asks);
  const bidCum = cumulative(bids);
  const max = Math.max(askCum[askCum.length - 1] ?? 0, bidCum[bidCum.length - 1] ?? 0, 1e-12);
  const bestAsk = asks[0]?.[0];
  const bestBid = bids[0]?.[0];
  const spread = bestAsk !== undefined && bestBid !== undefined ? bestAsk - bestBid : null;
  const spreadBps = spread !== null && bestAsk !== undefined && bestBid !== undefined ? (spread / ((bestAsk + bestBid) / 2)) * 10_000 : null;

  const row = (price: number, qty: number, total: number, side: 'ask' | 'bid') => (
    <div key={`${side}${price}`} className={chart.bookRow} role="button" tabIndex={0} title={`Use ${fmtInstrumentPrice(price)} as the limit price`} onClick={() => onPickPrice(price)} onKeyDown={(e) => e.key === 'Enter' && onPickPrice(price)}>
      <span className={`${chart.bookBar} ${side === 'ask' ? chart.bookBarAsk : chart.bookBarBid}`} style={{ width: `${(total / max) * 100}%` }} aria-hidden />
      <span className={`${chart.bookCell} num ${side === 'ask' ? 'sell' : 'buy'}`}>{fmtInstrumentPrice(price)}</span>
      <span className={`${chart.bookCell} ${chart.bookNum} num`}>{fmtDecimal(qty, 6)}</span>
      <span className={`${chart.bookCell} ${chart.bookNum} num`}>{fmtDecimal(total, 4)}</span>
    </div>
  );

  return (
    <Panel title="Order book" actions={<span className={chart.legendDim}>{exchangeLabel(exchange)}</span>} flush>
      {!data && !error ? (
        <div style={{ display: 'grid', gap: 8, padding: 12 }} aria-busy="true">
          <Skeleton height={12} />
          <Skeleton height={12} />
          <Skeleton height={12} width="70%" />
        </div>
      ) : !data && error ? (
        <div style={{ padding: 12 }}>
          <InlineAlert severity="error" title="The order book could not load" detail={error.message} />
        </div>
      ) : (
        <div className={chart.bookRows}>
          <div className={chart.bookHead}>
            <span>Price</span>
            <span className={chart.bookNum}>Size</span>
            <span className={chart.bookNum}>Total</span>
          </div>
          {[...asks].reverse().map(([p, q], i) => row(p, q, askCum[asks.length - 1 - i], 'ask'))}
          <div className={chart.bookMid}>
            <span className={`${chart.bookMidPrice} num`}>{bestBid !== undefined && bestAsk !== undefined ? fmtInstrumentPrice((bestBid + bestAsk) / 2) : '-'}</span>
            <span className={`${chart.legendDim} num`}>{spread !== null ? `Spread ${fmtInstrumentPrice(spread)} (${fmtBps(spreadBps)})` : ''}</span>
          </div>
          {bids.map(([p, q], i) => row(p, q, bidCum[i], 'bid'))}
          {data?.stale && <p className={chart.hint}>Delayed: the exchange did not answer, so this is the last copy the server had.</p>}
        </div>
      )}
    </Panel>
  );
}
