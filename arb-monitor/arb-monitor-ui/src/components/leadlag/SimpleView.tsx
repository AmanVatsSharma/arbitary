'use client';

import type { FollowParams, FollowStudy, LeadLagOverview } from '@arb-monitor/shared-types';
import { describeError } from '../../lib/error-messages';
import { windowLabel } from '../../lib/leadlag-format';
import { firstMoverSentence, sureLabel, timingCaveat } from '../../lib/plain-language';
import type { Resource } from '../../lib/use-resource';
import { Badge, InlineAlert, Panel, Skeleton } from '../ui';
import { LagLadder } from './LagLadder';
import styles from './leadlag.module.css';
import { PriceChartPanel } from './PriceChartPanel';
import simple from './simple.module.css';
import { WouldItPay } from './WouldItPay';

/** The page for someone who has never heard of basis points: four questions, answered in order. */
export function SimpleView({
  overview,
  study,
  follow,
}: {
  overview: Resource<LeadLagOverview>;
  study: Resource<FollowStudy>;
  follow: FollowParams;
}) {
  const { data, error, loading } = overview;
  const caveat = data ? timingCaveat(data.verdict, data.feeds) : null;

  return (
    <div className={`${styles.page} ${simple.root}`}>
      <Panel title="Which exchange sees price moves first?">
        {!data && loading && (
          <div aria-busy="true" style={{ display: 'grid', gap: 12 }}>
            <Skeleton width="70%" height={24} />
            <Skeleton width="55%" height={14} />
          </div>
        )}
        {!data && !loading && error && <InlineAlert severity="error" title={describeError(error).title} detail={describeError(error).detail} />}
        {data && (
          <>
            <div className={styles.verdict}>
              <div>
                <div className={styles.eyebrow}>
                  <Badge tone={data.verdict.confidence === 'none' ? 'neutral' : data.verdict.confidence === 'low' ? 'warn' : 'accent'}>
                    How sure: {sureLabel(data.verdict.confidence)}
                  </Badge>
                  <span>{data.symbol}</span>
                  <span>Based on the last {windowLabel(data.windowSec)}</span>
                </div>
                <p className={simple.sentence}>{firstMoverSentence(data.verdict)}</p>
              </div>
              {data.verdict.leaders.length > 0 && (
                <div>
                  <div className={styles.ladderTitle}>Head start over the first mover</div>
                  <LagLadder verdict={data.verdict} />
                </div>
              )}
            </div>
            {caveat && <p className={simple.timingNote}>{caveat}</p>}
          </>
        )}
      </Panel>

      <div className={simple.desk}>
        <PriceChartPanel title="Live: the last 20 seconds on every exchange" windowSec={20} points={400} intervalMs={1000} height={340} />
        <WouldItPay study={study} follow={follow} />
      </div>

      <p className={simple.footnote}>Replay on recorded data, not a promise. Orders can only be placed on Binance.</p>
    </div>
  );
}
