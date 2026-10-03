'use client';

import { memo } from 'react';
import type { ExchangeQuote } from '@arb-monitor/shared-types';
import { useNow } from '../../hooks/useNow';
import { EXCHANGE_ORDER } from '../../lib/exchange-meta';
import { fmtMoney, fmtMs, fmtNum, fmtPrice } from '../../lib/format';
import { bestBidAsk, freshQuotes, isFresh, referenceMid } from '../../lib/market-math';
import { useDashboardState } from '../../lib/stream-store';
import { Badge, Panel } from '../ui';
import table from '../ui/table.module.css';
import { ExchangeLabel } from './ExchangeLabel';

const DASH = '-';

function QuotesMatrixBase() {
  const quotes = useDashboardState((s) => s.quotes);
  // Re-evaluates staleness and ages every second, even when no new quote arrives.
  const now = useNow();

  const byExchange = new Map(quotes.map((q) => [q.exchange, q]));
  const fresh = freshQuotes(quotes, now);
  const { bestBid, bestAsk } = bestBidAsk(fresh);
  const refMid = referenceMid(fresh);

  return (
    <Panel
      title="Cross-exchange quotes"
      flush
      actions={
        <span className="faint num">
          {fresh.length}/{EXCHANGE_ORDER.length} live
          {refMid !== null && `, reference mid $${fmtPrice(refMid)}`}
        </span>
      }
      footer="Best bid and Best ask mark the highest bid and lowest ask across live venues. Delta is the mid price's distance from the reference, in basis points. Order-path RTT is the REST round trip (Binance: websocket push delay), a proxy for order latency."
    >
      <div className={table.wrap}>
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">Exchange</th>
              <th scope="col" className={table.n}>
                Last
              </th>
              <th scope="col" className={table.n}>
                Bid
              </th>
              <th scope="col" className={table.n}>
                Ask
              </th>
              <th scope="col" className={table.n}>
                Spread
              </th>
              <th scope="col" className={table.n}>
                Spread bps
              </th>
              <th scope="col" className={table.n}>
                Delta vs ref
              </th>
              <th scope="col" className={table.n}>
                Order-path RTT
              </th>
              <th scope="col" className={table.n}>
                Age
              </th>
            </tr>
          </thead>
          <tbody>
            {quotes.length === 0 ? (
              <tr>
                <td colSpan={9} className={table.empty}>
                  Waiting for quotes
                </td>
              </tr>
            ) : (
              EXCHANGE_ORDER.map((key) => {
                const q = byExchange.get(key) as ExchangeQuote | undefined;
                if (!q) {
                  return (
                    <tr key={key}>
                      <td>
                        <ExchangeLabel exchange={key} />
                      </td>
                      <td colSpan={8} className={table.dim}>
                        No quote yet
                      </td>
                    </tr>
                  );
                }
                const live = isFresh(q, now);
                const isBestBid = live && bestBid !== null && q.bid === bestBid;
                const isBestAsk = live && bestAsk !== null && q.ask === bestAsk;
                const mid = (q.bid + q.ask) / 2;
                const deltaBps = refMid !== null && live ? ((mid - refMid) / refMid) * 10_000 : null;
                const spreadBps = q.ask > q.bid ? ((q.ask - q.bid) / mid) * 10_000 : null;
                return (
                  <tr key={key} className={live ? undefined : table.rowStale}>
                    <td>
                      <span className={table.exCell}>
                        <ExchangeLabel exchange={key} />
                        <Badge>{q.source.toUpperCase()}</Badge>
                      </span>
                    </td>
                    <td className={table.n}>{q.last !== null ? `$${fmtPrice(q.last)}` : DASH}</td>
                    <td className={table.n}>
                      {isBestBid && <Badge tone="accent">Best bid</Badge>} ${fmtPrice(q.bid)}
                    </td>
                    <td className={table.n}>
                      {isBestAsk && <Badge tone="accent">Best ask</Badge>} ${fmtPrice(q.ask)}
                    </td>
                    <td className={`${table.n} ${table.dim}`}>{q.ask > q.bid ? fmtMoney(q.ask - q.bid) : DASH}</td>
                    <td className={`${table.n} ${table.dim}`}>{spreadBps !== null ? fmtNum(spreadBps, 1) : DASH}</td>
                    <td className={`${table.n} ${table.dim}`}>
                      {deltaBps !== null ? `${deltaBps >= 0 ? '+' : ''}${fmtNum(deltaBps, 1)} bps` : DASH}
                    </td>
                    <td className={table.n}>{q.rttMs !== null ? fmtMs(q.rttMs) : DASH}</td>
                    <td className={`${table.n} ${table.dim}`}>
                      {live ? `${Math.max(0, Math.round((now - q.receivedAt) / 100) / 10)}s` : 'Stale'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export const QuotesMatrix = memo(QuotesMatrixBase);
