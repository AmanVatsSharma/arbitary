'use client';

import { fmtPct, fmtSignedMoney } from '../../lib/format';
import { useDashboardState } from '../../lib/stream-store';
import { Panel } from '../ui';
import { ArrowRight } from '../ui/icons';
import { ExchangeLabel } from './ExchangeLabel';
import styles from './market.module.css';

/** The best net route right now, or an honest "no net edge" with the closest route for context. */
export function BestRoute() {
  const opportunities = useDashboardState((s) => s.opportunities);
  const best = opportunities[0];

  return (
    <Panel title="Best route">
      {!best ? (
        <p className="faint">Collecting cross-exchange quotes.</p>
      ) : best.netPct > 0 ? (
        <div className={styles.bestRoute}>
          <div className={styles.bestRoute__route}>
            <ExchangeLabel exchange={best.buyExchange} />
            <ArrowRight size={16} role="img" aria-label="to" className="faint" />
            <ExchangeLabel exchange={best.sellExchange} />
          </div>
          <div className={styles.bestRoute__figures}>
            <span className="num buy">{fmtPct(best.netPct)}</span>
            <span className="num faint">net, {fmtSignedMoney(best.netDiff)} per unit</span>
          </div>
          <div className="faint">
            Data age {best.worstLegAgeMs < 1_000 ? `${best.worstLegAgeMs}ms` : `${Math.round(best.worstLegAgeMs / 100) / 10}s`}
          </div>
        </div>
      ) : (
        <div className={styles.bestRoute}>
          <div className={styles.bestRoute__title}>No net edge right now</div>
          <div className="faint">
            Closest route: {' '}
            <span className="num">{fmtPct(best.netPct)}</span> net after fees.
          </div>
        </div>
      )}
    </Panel>
  );
}
