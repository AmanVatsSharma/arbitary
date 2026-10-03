'use client';

import { memo } from 'react';
import { fmtMs, fmtPct, fmtPrice, fmtSignedMoney } from '../../lib/format';
import { useDashboardState } from '../../lib/stream-store';
import { Badge, InlineAlert, Panel } from '../ui';
import { ArrowRight } from '../ui/icons';
import table from '../ui/table.module.css';
import { ExchangeLabel } from './ExchangeLabel';

const DASH = '-';
const gainClass = (v: number) => (v > 0 ? 'buy' : v < 0 ? 'sell' : '');

/** `limit` shows only the top N routes (the Overview uses 5); the Market page shows them all. */
function ArbOpportunitiesBase({ limit }: { limit?: number }) {
  const opportunities = useDashboardState((s) => s.opportunities);
  const quotes = useDashboardState((s) => s.quotes);
  const routeStats = useDashboardState((s) => s.routeStats);
  const baseSymbol = useDashboardState((s) => s.arbBaseSymbol);

  const rtt = new Map(quotes.map((q) => [q.exchange, q.rttMs]));
  const statByRoute = new Map(routeStats.map((s) => [`${s.buyExchange}>${s.sellExchange}`, s]));

  const best = opportunities[0];
  const bestIsReal = best !== undefined && best.netPct > 0;
  const shown = limit ? opportunities.slice(0, limit) : opportunities;

  return (
    <Panel
      title={`${limit ? 'Top routes' : 'All routes ranked'}${baseSymbol ? `, ${baseSymbol}` : ''}`}
      flush
      actions={bestIsReal ? <Badge tone="accent">Best {fmtPct(best.netPct)} net</Badge> : <Badge>No net edge</Badge>}
      footer="Net = sell bid minus taker fee, minus (buy ask plus taker fee). Defaults: 0.10% per leg (MEXC 0.05%). Path is each venue's order-path RTT. Quotes older than 6 seconds are excluded."
    >
      <div style={{ padding: '12px 16px 0' }}>
        <InlineAlert
          severity="info"
          title="Spreads are informational"
          detail="Orders can only be placed on Binance, so cross-exchange arbitrage cannot be executed from this dashboard."
        />
      </div>
      <div className={table.wrap} style={{ marginTop: 12 }}>
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">Route</th>
              <th scope="col" className={table.n}>
                Buy at ask
              </th>
              <th scope="col" className={table.n}>
                Sell at bid
              </th>
              <th scope="col" className={table.n}>
                Gross
              </th>
              <th scope="col" className={table.n}>
                Net %
              </th>
              <th scope="col" className={table.n}>
                Net $ / unit
              </th>
              <th scope="col" className={table.n}>
                Buy path
              </th>
              <th scope="col" className={table.n}>
                Sell path
              </th>
              <th scope="col" className={table.n}>
                Data age
              </th>
              <th scope="col" className={table.n} title="This session: positive samples out of all samples, and the highest net %">
                Session
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={10} className={table.empty}>
                  Collecting cross-exchange quotes
                </td>
              </tr>
            ) : (
              shown.map((o) => {
                const stat = statByRoute.get(`${o.buyExchange}>${o.sellExchange}`);
                const buyRtt = rtt.get(o.buyExchange);
                const sellRtt = rtt.get(o.sellExchange);
                return (
                  <tr key={`${o.buyExchange}->${o.sellExchange}`}>
                    <td>
                      <span className={table.exCell}>
                        <ExchangeLabel exchange={o.buyExchange} />
                        <ArrowRight size={14} role="img" aria-label="to" className="faint" />
                        <ExchangeLabel exchange={o.sellExchange} />
                      </span>
                    </td>
                    <td className={table.n}>${fmtPrice(o.buyPrice)}</td>
                    <td className={table.n}>${fmtPrice(o.sellPrice)}</td>
                    <td className={`${table.n} ${gainClass(o.grossDiff)}`}>
                      {fmtSignedMoney(o.grossDiff)} ({fmtPct(o.grossPct)})
                    </td>
                    <td className={`${table.n} ${gainClass(o.netPct)}`}>{fmtPct(o.netPct)}</td>
                    <td className={`${table.n} ${gainClass(o.netDiff)}`}>
                      {fmtSignedMoney(o.netDiff)}
                    </td>
                    <td className={`${table.n} ${table.dim}`}>
                      {buyRtt !== undefined && buyRtt !== null ? fmtMs(buyRtt) : DASH}
                    </td>
                    <td className={`${table.n} ${table.dim}`}>
                      {sellRtt !== undefined && sellRtt !== null ? fmtMs(sellRtt) : DASH}
                    </td>
                    <td className={`${table.n} ${table.dim}`}>
                      {o.worstLegAgeMs < 1_000 ? `${o.worstLegAgeMs}ms` : `${Math.round(o.worstLegAgeMs / 100) / 10}s`}
                    </td>
                    <td className={`${table.n} ${table.dim}`}>
                      {stat ? `${stat.positiveSamples}/${stat.samples}, max ${fmtPct(stat.maxNetPct)}` : DASH}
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

export const ArbOpportunities = memo(ArbOpportunitiesBase);
