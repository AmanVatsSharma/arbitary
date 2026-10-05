'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { FollowParams } from '@arb-monitor/shared-types';
import { FeedHealth } from '../../components/leadlag/FeedHealth';
import { FollowLab } from '../../components/leadlag/FollowLab';
import { HowToRead } from '../../components/leadlag/HowToRead';
import { LagCurve } from '../../components/leadlag/LagCurve';
import { LagMatrix, PairTable } from '../../components/leadlag/LagMatrix';
import { PriceChartPanel, type EventMarker } from '../../components/leadlag/PriceChartPanel';
import { VerdictPanel } from '../../components/leadlag/VerdictPanel';
import styles from '../../components/leadlag/leadlag.module.css';
import { PageHeader, SegmentedControl } from '../../components/ui';
import { useFollowStudy, useLeadLagOverview } from '../../hooks/useLeadLag';
import { exchangeLabel } from '../../lib/exchange-meta';
import { defaultFollowParams } from '../../lib/follow-form';
import { binAllowed, fmtBps, windowLabel } from '../../lib/leadlag-format';

const WINDOWS = ['60', '300', '900'] as const;
const BINS = ['25', '50', '100'] as const;

export default function LeadLagPage() {
  const [windowSec, setWindowSec] = useState<string>('300');
  const [binMs, setBinMs] = useState<string>('100');
  const w = Number(windowSec);
  const overview = useLeadLagOverview(w, Number(binMs));

  const [follow, setFollow] = useState<FollowParams>(() => defaultFollowParams('binance', 'okx'));
  const study = useFollowStudy(follow);

  // Start the Follow Lab on the measured leader and its slowest follower, until the user picks their own.
  const touched = useRef(false);
  const verdict = overview.data?.verdict;
  useEffect(() => {
    if (touched.current || !verdict || verdict.leaders.length === 0 || verdict.followers.length === 0) return;
    const leader = verdict.leaders[0];
    const follower = verdict.followers[verdict.followers.length - 1].venue;
    setFollow((p) => (p.leader === leader && p.follower === follower ? p : defaultFollowParams(leader, follower)));
    touched.current = true;
  }, [verdict]);

  // The leader's micro-trends, marked on the live scope so the page tells one story.
  const markers = useMemo<EventMarker[] | undefined>(() => {
    const s = study.data;
    if (!s) return undefined;
    return s.events.map((e) => ({
      t: e.t,
      direction: e.direction,
      title: `${exchangeLabel(s.params.leader)} ${fmtBps(e.leaderMoveBps)} within ${s.params.triggerWindowMs} ms`,
    }));
  }, [study.data]);

  return (
    <>
      <PageHeader
        title="Lead-Lag"
        description="Which exchange shows a price move first, and whether the others can be followed. Measured from live public order-book feeds, all stamped on one clock at this server."
      />
      <div className={styles.page}>
        <div className={styles.filters}>
          <div className={styles.filterGroup}>
            <span className={styles.filterLabel}>History</span>
            <SegmentedControl
              ariaLabel="History window"
              value={windowSec}
              onChange={(v) => {
                setWindowSec(v);
                // A longer window cannot be analysed at the finest resolution: step up to one that works.
                if (!binAllowed(Number(v), Number(binMs))) setBinMs('50');
              }}
              options={WINDOWS.map((v) => ({ value: v, label: windowLabel(Number(v)) }))}
            />
          </div>
          <div className={styles.filterGroup}>
            <span className={styles.filterLabel}>Timing resolution</span>
            <SegmentedControl
              ariaLabel="Timing resolution"
              value={binMs}
              onChange={setBinMs}
              options={BINS.map((v) => ({ value: v, label: `${v} ms`, disabled: !binAllowed(w, Number(v)) }))}
            />
          </div>
        </div>

        <VerdictPanel resource={overview} />

        <PriceChartPanel
          title="Micro-trend scope: the last 20 seconds, live"
          windowSec={20}
          points={400}
          intervalMs={1000}
          height={300}
          markers={markers}
          markerCaption={`Triangles mark micro-trends on ${exchangeLabel(follow.leader)} (at least ${follow.thresholdBps} bps within ${follow.triggerWindowMs} ms), set in the Follow Lab below.`}
        />

        <PriceChartPanel title={`Price, all venues: the last ${windowLabel(w)}`} windowSec={w} points={600} intervalMs={2000} height={300} />

        {overview.data && (
          <div className={styles.twoCol}>
            <LagMatrix overview={overview.data} />
            <LagCurve overview={overview.data} />
          </div>
        )}

        {overview.data && <PairTable overview={overview.data} />}

        <FollowLab
          params={follow}
          onChange={(p) => {
            touched.current = true;
            setFollow(p);
          }}
          study={study}
        />

        {overview.data && <FeedHealth overview={overview.data} />}

        <HowToRead />
      </div>
    </>
  );
}
