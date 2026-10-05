'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { FollowParams } from '@arb-monitor/shared-types';
import { useFollowStudy, useLeadLagOverview } from '../../hooks/useLeadLag';
import { exchangeLabel } from '../../lib/exchange-meta';
import { defaultFollowParams } from '../../lib/follow-form';
import { binAllowed, fmtBps } from '../../lib/leadlag-format';
import { PageHeader, SegmentedControl } from '../ui';
import type { EventMarker } from './PriceChartPanel';
import { ProView } from './ProView';
import { SimpleView } from './SimpleView';

type View = 'simple' | 'pro';

const VIEWS: Array<{ value: View; label: string }> = [
  { value: 'simple', label: 'Simple' },
  { value: 'pro', label: 'Pro' },
];

const DESCRIPTION: Record<View, string> = {
  simple: 'Which exchange shows a price move first, and would copying it on a slower one make money? Live prices from four exchanges.',
  pro: 'Which exchange shows a price move first, and whether the others can be followed. Measured from live public order-book feeds, all stamped on one clock at this server.',
};

/**
 * Owns the data for both views, so switching between them never refetches. The view is also kept in
 * the address (?view=pro) so a link opens the right one.
 */
export function LeadLagClient() {
  const search = useSearchParams();
  const [view, setView] = useState<View>(() => (search.get('view') === 'pro' ? 'pro' : 'simple'));
  const changeView = (v: View) => {
    setView(v);
    const url = new URL(window.location.href);
    url.searchParams.set('view', v);
    window.history.replaceState(null, '', url);
  };

  const [windowSec, setWindowSec] = useState(300);
  const [binMs, setBinMs] = useState(100);
  const overview = useLeadLagOverview(windowSec, binMs);

  const [follow, setFollow] = useState<FollowParams>(() => defaultFollowParams('binance', 'okx'));
  const study = useFollowStudy(follow);

  // Start the follow pair on the measured leader and its slowest follower, until the user picks their own.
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
        description={DESCRIPTION[view]}
        actions={<SegmentedControl ariaLabel="View" value={view} onChange={changeView} options={VIEWS} />}
      />
      {view === 'simple' ? (
        <SimpleView overview={overview} study={study} follow={follow} />
      ) : (
        <ProView
          windowSec={windowSec}
          binMs={binMs}
          onWindowChange={(sec) => {
            setWindowSec(sec);
            // A longer window cannot be analysed at the finest resolution: step up to one that works.
            if (!binAllowed(sec, binMs)) setBinMs(50);
          }}
          onBinChange={setBinMs}
          overview={overview}
          follow={follow}
          onFollowChange={(p) => {
            touched.current = true;
            setFollow(p);
          }}
          study={study}
          markers={markers}
        />
      )}
    </>
  );
}
