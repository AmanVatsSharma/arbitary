'use client';

import { memo } from 'react';
import type { ExchangeQuote } from '@arb-monitor/shared-types';
import { useDashboardState } from '../lib/stream-store';
import { fmtMs, fmtNum, fmtPrice } from '../lib/format';
import { EXCHANGE_META, EXCHANGE_ORDER } from './exchange-meta';
import styles from './ui.module.css';

const QUOTE_STALE_AFTER_MS = 6_000;

function QuotesMatrixBase() {
  const quotes = useDashboardState((s) => s.quotes);

  const byExchange = new Map(quotes.map((q) => [q.exchange, q]));
  const now = Date.now();
  const fresh = quotes.filter(
    (q) => now - q.receivedAt <= QUOTE_STALE_AFTER_MS && q.bid > 0 && q.ask > 0,
  );
  const bestBid = fresh.length ? Math.max(...fresh.map((q) => q.bid)) : null;
  const bestAsk = fresh.length ? Math.min(...fresh.map((q) => q.ask)) : null;

  // Reference mid = Binance when fresh, else the mean of fresh mids.
  const mids = fresh.map((q) => (q.bid + q.ask) / 2);
  const refMid =
    (() => {
      const b = fresh.find((q) => q.exchange === 'binance');
      return b ? (b.bid + b.ask) / 2 : null;
    })() ?? (mids.length ? mids.reduce((a, b) => a + b, 0) / mids.length : null);

  return (
    <section className={styles.panel} aria-label="Cross-exchange quotes">
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Cross-Exchange Quotes</span>
        <span className={styles.faint}>
          {fresh.length}/{EXCHANGE_ORDER.length} live
          {refMid !== null && ` · ref mid $${fmtPrice(refMid)}`}
        </span>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Exchange</th>
              <th>Last</th>
              <th>Bid</th>
              <th>Ask</th>
              <th>Spread</th>
              <th>Spread bps</th>
              <th>Δ vs Ref</th>
              <th>Order-Path RTT</th>
              <th>Age</th>
            </tr>
          </thead>
          <tbody>
            {quotes.length === 0 ? (
              <tr>
                <td colSpan={9} className={styles.faint} style={{ textAlign: 'center' }}>
                  Waiting for quotes…
                </td>
              </tr>
            ) : (
              EXCHANGE_ORDER.map((key) => {
                const q = byExchange.get(key) as ExchangeQuote | undefined;
                if (!q) {
                  return (
                    <tr key={key}>
                      <td>
                        <span className={styles.exCell}>
                          <span className={styles.exSwatch} style={{ background: EXCHANGE_META[key].color }} />
                          {EXCHANGE_META[key].label}
                        </span>
                      </td>
                      <td colSpan={8} className={styles.faint}>
                        no quote yet
                      </td>
                    </tr>
                  );
                }
                const stale = now - q.receivedAt > QUOTE_STALE_AFTER_MS;
                const isBestBid = !stale && bestBid !== null && q.bid === bestBid;
                const isBestAsk = !stale && bestAsk !== null && q.ask === bestAsk;
                const mid = (q.bid + q.ask) / 2;
                const deltaBps =
                  refMid !== null && !stale ? ((mid - refMid) / refMid) * 10_000 : null;
                const spreadBps =
                  q.ask > q.bid ? ((q.ask - q.bid) / mid) * 10_000 : null;
                return (
                  <tr key={key} className={stale ? styles.rowStale : undefined}>
                    <td>
                      <span className={styles.exCell}>
                        <span className={styles.exSwatch} style={{ background: EXCHANGE_META[key].color }} />
                        {EXCHANGE_META[key].label}
                        <span className={`${styles.pill} ${styles.pillIdle}`} style={{ marginLeft: 6 }}>
                          {q.source.toUpperCase()}
                        </span>
                      </span>
                    </td>
                    <td>{q.last !== null ? `$${fmtPrice(q.last)}` : '—'}</td>
                    <td className={isBestBid ? styles.cellGood : undefined}>
                      ${fmtPrice(q.bid)}
                      {isBestBid ? ' ★' : ''}
                    </td>
                    <td className={isBestAsk ? styles.cellBad : undefined}>
                      ${fmtPrice(q.ask)}
                      {isBestAsk ? ' ★' : ''}
                    </td>
                    <td className={styles.faint}>
                      {q.ask > q.bid ? `$${fmtNum(q.ask - q.bid)}` : '—'}
                    </td>
                    <td className={styles.faint}>
                      {spreadBps !== null ? fmtNum(spreadBps, 1) : '—'}
                    </td>
                    <td
                      className={
                        deltaBps === null
                          ? styles.faint
                          : deltaBps > 0.5
                            ? styles.cellGood
                            : deltaBps < -0.5
                              ? styles.cellBad
                              : undefined
                      }
                    >
                      {deltaBps !== null
                        ? `${deltaBps >= 0 ? '+' : ''}${fmtNum(deltaBps, 1)} bps`
                        : '—'}
                    </td>
                    <td>{q.rttMs !== null ? fmtMs(q.rttMs) : '—'}</td>
                    <td className={styles.faint}>
                      {stale
                        ? 'stale'
                        : `${Math.max(0, Math.round((now - q.receivedAt) / 100) / 10)}s`}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <div className={styles.panelFoot}>
        Δ vs Ref = mid deviation from Binance (or mean) in basis points ·
        Order-path RTT = REST round-trip (Binance: WS push delay) — proxy for
        order placement latency; true signed-order latency needs API keys · ★ =
        best across venues.
      </div>
    </section>
  );
}

export const QuotesMatrix = memo(QuotesMatrixBase);
