'use client';

import type { ExchangeType } from '@arb-monitor/shared-types';
import { useTrades } from '../../hooks/useMarketData';
import { fmtDecimal } from '../../lib/format';
import { fmtInstrumentPrice } from '../../lib/instruments';
import { InlineAlert, Panel, Skeleton } from '../ui';
import chart from '../chart/chart.module.css';

const clock = (t: number) => new Date(t).toISOString().slice(11, 19);

/** The latest trades on the exchange for this market (public data), newest first, coloured by who was the taker. */
export function TradesTape({ exchange, symbol }: { exchange: ExchangeType; symbol: string }) {
  const { data, error } = useTrades(exchange, symbol);
  return (
    <Panel title="Recent trades" actions={<span className={chart.legendDim}>UTC</span>} flush>
      {!data && !error ? (
        <div style={{ display: 'grid', gap: 8, padding: 12 }} aria-busy="true">
          <Skeleton height={12} />
          <Skeleton height={12} />
          <Skeleton height={12} width="70%" />
        </div>
      ) : !data && error ? (
        <div style={{ padding: 12 }}>
          <InlineAlert severity="error" title="The trades could not load" detail={error.message} />
        </div>
      ) : (
        <div className={chart.tapeScroll}>
          <div className={chart.bookHead}>
            <span>Price</span>
            <span className={chart.bookNum}>Size</span>
            <span className={chart.bookNum}>Time</span>
          </div>
          {(data?.trades ?? []).map((t) => (
            <div key={`${t.id}`} className={chart.tapeRow}>
              <span className={`num ${t.side === 'buy' ? 'buy' : 'sell'}`}>{fmtInstrumentPrice(t.price)}</span>
              <span className={`${chart.bookNum} num`}>{fmtDecimal(t.qty, 6)}</span>
              <span className={`${chart.bookNum} ${chart.legendDim} num`}>{clock(t.t)}</span>
            </div>
          ))}
          {data && data.trades.length === 0 && <p className={chart.hint}>No recent trades.</p>}
        </div>
      )}
    </Panel>
  );
}
