'use client';

import { memo } from 'react';
import { useDashboardState } from '../lib/stream-store';
import { fmtMs, fmtNum, fmtPct, fmtPrice } from '../lib/format';
import { EXCHANGE_META } from './exchange-meta';
import styles from './ui.module.css';

function ArbOpportunitiesBase() {
  const opportunities = useDashboardState((s) => s.opportunities);
  const quotes = useDashboardState((s) => s.quotes);
  const routeStats = useDashboardState((s) => s.routeStats);
  const baseSymbol = useDashboardState((s) => s.arbBaseSymbol);

  const rtt = new Map(quotes.map((q) => [q.exchange, q.rttMs]));
  const statByRoute = new Map(
    routeStats.map((s) => [`${s.buyExchange}>${s.sellExchange}`, s]),
  );

  const best = opportunities[0];
  const bestIsReal = best !== undefined && best.netPct > 0;

  return (
    <section className={styles.panel} aria-label="Arbitrage opportunities">
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>
          All Routes Ranked · {baseSymbol ?? 'BTC/USDT'}
        </span>
        {bestIsReal ? (
          <span className={`${styles.pill} ${styles.pillLive}`}>
            <span className={`${styles.dot} ${styles.dotPulse}`} />
            BEST {fmtPct(best.netPct)} NET
          </span>
        ) : (
          <span className={`${styles.pill} ${styles.pillIdle}`}>NO NET EDGE</span>
        )}
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Route</th>
              <th>Buy @ Ask</th>
              <th>Sell @ Bid</th>
              <th>Gross</th>
              <th>Net %</th>
              <th>Net $ / unit</th>
              <th>Buy Path</th>
              <th>Sell Path</th>
              <th>Data Age</th>
              <th title="Session: positive samples / max net %">Session</th>
            </tr>
          </thead>
          <tbody>
            {opportunities.length === 0 ? (
              <tr>
                <td colSpan={10} className={styles.faint} style={{ textAlign: 'center' }}>
                  Collecting cross-exchange quotes…
                </td>
              </tr>
            ) : (
              opportunities.map((o) => {
                const buyMeta = EXCHANGE_META[o.buyExchange];
                const sellMeta = EXCHANGE_META[o.sellExchange];
                const profitable = o.netPct > 0;
                const stat = statByRoute.get(`${o.buyExchange}>${o.sellExchange}`);
                return (
                  <tr
                    key={`${o.buyExchange}->${o.sellExchange}`}
                    className={profitable ? styles.rowBest : undefined}
                  >
                    <td>
                      <span className={styles.routeCell}>
                        <span className={styles.exSwatch} style={{ background: buyMeta.color }} />
                        {buyMeta.label}
                        <span className={styles.routeArrow}>→</span>
                        <span className={styles.exSwatch} style={{ background: sellMeta.color }} />
                        {sellMeta.label}
                      </span>
                    </td>
                    <td>${fmtPrice(o.buyPrice)}</td>
                    <td>${fmtPrice(o.sellPrice)}</td>
                    <td className={o.grossDiff >= 0 ? styles.cellGood : styles.cellBad}>
                      {o.grossDiff >= 0 ? '+' : ''}${fmtNum(o.grossDiff)} ({fmtPct(o.grossPct)})
                    </td>
                    <td className={profitable ? styles.cellGood : styles.cellBad}>
                      {fmtPct(o.netPct)}
                    </td>
                    <td className={profitable ? styles.cellGood : undefined}>
                      {o.netDiff >= 0 ? '+' : ''}${fmtNum(o.netDiff)}
                    </td>
                    <td className={styles.faint}>
                      {rtt.has(o.buyExchange) ? fmtMs(rtt.get(o.buyExchange)!) : '—'}
                    </td>
                    <td className={styles.faint}>
                      {rtt.has(o.sellExchange) ? fmtMs(rtt.get(o.sellExchange)!) : '—'}
                    </td>
                    <td className={styles.faint}>
                      {o.worstLegAgeMs < 1_000
                        ? `${o.worstLegAgeMs}ms`
                        : `${Math.round(o.worstLegAgeMs / 100) / 10}s`}
                    </td>
                    <td className={styles.faint}>
                      {stat
                        ? `${stat.positiveSamples}/${stat.samples} · max ${fmtPct(stat.maxNetPct)}`
                        : '—'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <div className={styles.panelFoot}>
        Net = sell bid − taker fee − (buy ask + taker fee) · defaults 0.10%/leg
        (MEXC 0.05%) · Path = venue order-path RTT (REST round-trip / WS push
        delay) · stale legs (&gt;6s) excluded
      </div>
    </section>
  );
}

export const ArbOpportunities = memo(ArbOpportunitiesBase);
