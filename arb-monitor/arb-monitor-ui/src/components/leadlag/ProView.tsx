'use client';

import type { FollowParams, FollowStudy, LeadLagOverview } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { binAllowed, windowLabel } from '../../lib/leadlag-format';
import type { Resource } from '../../lib/use-resource';
import { SegmentedControl } from '../ui';
import { FeedHealth } from './FeedHealth';
import { FollowLab } from './FollowLab';
import { HowToRead } from './HowToRead';
import { LagCurve } from './LagCurve';
import { LagMatrix, PairTable } from './LagMatrix';
import styles from './leadlag.module.css';
import { PriceChartPanel, type EventMarker } from './PriceChartPanel';
import { VerdictPanel } from './VerdictPanel';

const WINDOWS = ['60', '300', '900'] as const;
const BINS = ['25', '50', '100'] as const;

/** The full analysis: today's page, for questions and deep dives. */
export function ProView({
  windowSec,
  binMs,
  onWindowChange,
  onBinChange,
  overview,
  follow,
  onFollowChange,
  study,
  markers,
}: {
  windowSec: number;
  binMs: number;
  onWindowChange: (sec: number) => void;
  onBinChange: (ms: number) => void;
  overview: Resource<LeadLagOverview>;
  follow: FollowParams;
  onFollowChange: (p: FollowParams) => void;
  study: Resource<FollowStudy>;
  markers: EventMarker[] | undefined;
}) {
  return (
    <div className={styles.page}>
      <div className={styles.filters}>
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>History</span>
          <SegmentedControl
            ariaLabel="History window"
            value={String(windowSec)}
            onChange={(v) => onWindowChange(Number(v))}
            options={WINDOWS.map((v) => ({ value: v, label: windowLabel(Number(v)) }))}
          />
        </div>
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>Timing resolution</span>
          <SegmentedControl
            ariaLabel="Timing resolution"
            value={String(binMs)}
            onChange={(v) => onBinChange(Number(v))}
            options={BINS.map((v) => ({ value: v, label: `${v} ms`, disabled: !binAllowed(windowSec, Number(v)) }))}
          />
        </div>
      </div>

      <VerdictPanel resource={overview} />

      <div className={styles.twoCol}>
        <PriceChartPanel
          title="Micro-trend scope: the last 20 seconds, live"
          windowSec={20}
          points={400}
          intervalMs={1000}
          height={300}
          markers={markers}
          markerCaption={`Triangles mark micro-trends on ${exchangeLabel(follow.leader)} (at least ${follow.thresholdBps} bps within ${follow.triggerWindowMs} ms), set in the Follow Lab below.`}
        />
        <PriceChartPanel title={`Price, all venues: the last ${windowLabel(windowSec)}`} windowSec={windowSec} points={600} intervalMs={2000} height={300} />
      </div>

      {overview.data && (
        <div className={styles.twoCol}>
          <LagMatrix overview={overview.data} />
          <LagCurve overview={overview.data} />
        </div>
      )}

      {overview.data && <PairTable overview={overview.data} />}

      <FollowLab params={follow} onChange={onFollowChange} study={study} />

      {overview.data && <FeedHealth overview={overview.data} />}

      <HowToRead />
    </div>
  );
}
