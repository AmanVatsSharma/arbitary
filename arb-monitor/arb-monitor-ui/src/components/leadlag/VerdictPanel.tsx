'use client';

import type { LeadLagOverview } from '@arb-monitor/shared-types';
import type { Resource } from '../../lib/use-resource';
import { describeError } from '../../lib/error-messages';
import { confidenceLabel, windowLabel } from '../../lib/leadlag-format';
import { Badge, InlineAlert, Panel, Skeleton } from '../ui';
import { Info } from '../ui/icons';
import { LagLadder } from './LagLadder';
import styles from './leadlag.module.css';

/** The headline answer, in plain language, with its evidence and its caveats. */
export function VerdictPanel({ resource }: { resource: Resource<LeadLagOverview> }) {
  const { data, error, loading } = resource;

  return (
    <Panel title="Who moves first">
      {!data && loading && (
        <div aria-busy="true" style={{ display: 'grid', gap: 12 }}>
          <Skeleton width="40%" height={28} />
          <Skeleton width="70%" height={14} />
          <Skeleton width="55%" height={14} />
        </div>
      )}
      {!data && !loading && error && (
        <InlineAlert severity="error" title={describeError(error).title} detail={describeError(error).detail} />
      )}
      {data && (
        <>
          <div className={styles.verdict}>
            <div>
              <div className={styles.eyebrow}>
                <Badge tone={data.verdict.confidence === 'none' ? 'neutral' : data.verdict.confidence === 'low' ? 'warn' : 'accent'}>
                  {confidenceLabel(data.verdict.confidence)} confidence
                </Badge>
                {data.verdict.fitErrorMs !== null && (
                  <Badge tone={data.verdict.fitErrorMs > 1.5 * (data.binMs / 2) ? 'warn' : 'neutral'}>
                    Pairs agree within ±{Math.round(data.verdict.fitErrorMs)} ms
                  </Badge>
                )}
                <span>{data.symbol}</span>
                <span>Last {windowLabel(data.windowSec)}</span>
              </div>
              <h2 className={styles.headline}>{data.verdict.headline}</h2>
              <p className={styles.detail}>{data.verdict.detail}</p>
            </div>
            <div>
              <div className={styles.ladderTitle}>Typical delay behind the leaders</div>
              {data.verdict.leaders.length > 0 ? (
                <LagLadder verdict={data.verdict} />
              ) : (
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.5 }}>
                  <Info size={16} aria-hidden style={{ flex: 'none', marginTop: 2 }} />
                  <span>
                    {data.verdict.kind === 'simultaneous'
                      ? 'All measured venues move within the timing resolution of each other, so there is no ladder to draw.'
                      : 'There is no reliable ordering to draw yet. The matrix below shows which pairs, if any, have a measurable delay.'}
                  </span>
                </div>
              )}
            </div>
          </div>
          {data.notes.length > 0 && (
            <ul className={styles.verdictNotes}>
              {data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}
