'use client';

import { memo, useMemo, useState } from 'react';
import { useDashboardState } from '../lib/stream-store';
import { fmtMs, fmtNum, fmtPct, fmtPrice } from '../lib/format';
import { Sparkline } from './Sparkline';
import { EXCHANGE_META, EXCHANGE_ORDER } from './exchange-meta';
import styles from './BestOpportunity.module.css';

/** Hero panel — the single best route right now, big and unmissable. */
function BestOpportunityBase() {
  const opportunities = useDashboardState((s) => s.opportunities);
  const quotes = useDashboardState((s) => s.quotes);
  const baseSymbol = useDashboardState((s) => s.arbBaseSymbol);

  const best = opportunities[0];
  const now = Date.now();

  if (!best) {
    return (
      <section className={styles.hero} aria-label="Best opportunity">
        <div className={styles.panelHead}>
          <span className={styles.panelTitle}>
            Best Route Now · {baseSymbol ?? 'BTC/USDT'}
          </span>
        </div>
        <div style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--text-faint)' }}>
          Collecting cross-exchange quotes…
        </div>
      </section>
    );
  }

  const buyMeta = EXCHANGE_META[best.buyExchange];
  const sellMeta = EXCHANGE_META[best.sellExchange];
  const profitable = best.netPct > 0;
  const buyQuote = quotes.find((q) => q.exchange === best.buyExchange);
  const sellQuote = quotes.find((q) => q.exchange === best.sellExchange);
  const buyAge = buyQuote ? now - buyQuote.receivedAt : null;
  const sellAge = sellQuote ? now - sellQuote.receivedAt : null;

  return (
    <section className={styles.hero} aria-label="Best opportunity">
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>
          Best Route Now · {baseSymbol ?? 'BTC/USDT'}
        </span>
        <span className={`${styles.pill} ${profitable ? styles.pillLive : styles.pillIdle}`}>
          <span className={`${styles.dot} ${styles.dotPulse}`} />
          {profitable ? 'EDGE' : 'NO NET EDGE'}
        </span>
      </div>

      <div className={styles.heroBody}>
        <div className={styles.heroLegs}>
          <div className={styles.heroLeg} style={{ '--ex-color': buyMeta.color } as React.CSSProperties}>
            <div className={styles.heroLegTag}>BUY ON</div>
            <div className={styles.heroLegName}>{buyMeta.label}</div>
            <div className={styles.heroLegPrice}>${fmtPrice(best.buyPrice)}</div>
            <div className={styles.heroLegMeta}>
              {buyQuote?.rttMs != null ? `path ${fmtMs(buyQuote.rttMs)}` : 'path —'}
              {buyAge != null && ` · ${buyAge < 1_000 ? `${buyAge}ms` : `${Math.round(buyAge / 100) / 10}s`} old`}
            </div>
          </div>

          <div className={styles.heroArrow}>&rarr;</div>

          <div className={styles.heroLeg} style={{ '--ex-color': sellMeta.color } as React.CSSProperties}>
            <div className={styles.heroLegTag}>SELL ON</div>
            <div className={styles.heroLegName}>{sellMeta.label}</div>
            <div className={styles.heroLegPrice}>${fmtPrice(best.sellPrice)}</div>
            <div className={styles.heroLegMeta}>
              {sellQuote?.rttMs != null ? `path ${fmtMs(sellQuote.rttMs)}` : 'path —'}
              {sellAge != null && ` · ${sellAge < 1_000 ? `${sellAge}ms` : `${Math.round(sellAge / 100) / 10}s`} old`}
            </div>
          </div>
        </div>

        <div className={styles.heroNumbers}>
          <div className={`${styles.heroBig} ${profitable ? styles.cellGood : styles.cellBad}`}>
            {fmtPct(best.netPct)}
          </div>
          <div className={styles.heroBigSub}>NET after fees</div>
          <div className={styles.heroRow}>
            <span className={styles.faint}>Gross</span>
            <span className={best.grossDiff >= 0 ? styles.cellGood : styles.cellBad}>
              {best.grossDiff >= 0 ? '+' : ''}${fmtNum(best.grossDiff)} ({fmtPct(best.grossPct)})
            </span>
          </div>
          <div className={styles.heroRow}>
            <span className={styles.faint}>Net / unit</span>
            <span className={styles.mono}>
              {best.netDiff >= 0 ? '+' : ''}${fmtNum(best.netDiff)}
            </span>
          </div>
          <div className={styles.heroRow}>
            <span className={styles.faint}>Data age</span>
            <span className={styles.mono}>
              {best.worstLegAgeMs < 1_000
                ? `${best.worstLegAgeMs}ms`
                : `${Math.round(best.worstLegAgeMs / 100) / 10}s`}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

export const BestOpportunity = memo(BestOpportunityBase);
