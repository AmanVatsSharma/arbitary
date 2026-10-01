'use client';

import { useMemo, useState } from 'react';
import { useDashboardState } from '../lib/stream-store';
import styles from './TopOpportunities.module.css';

type FilterPair = 'all' | string;

export function TopOpportunities() {
  const routeStats = useDashboardState((s) => s.routeStats);
  const [pairFilter, setPairFilter] = useState<FilterPair>('all');
  const [sortBy, setSortBy] = useState<'netPct' | 'latency' | 'legs'>('netPct');
  const [minNet, setMinNet] = useState('0.05');

  const pairs = useMemo(() => {
    if (!routeStats) return [];
    return Array.from(new Set(routeStats.map((r) => `${r.buyExchange}/${r.sellExchange}`)));
  }, [routeStats]);

  const routes = useMemo(() => {
    if (!routeStats) return [];
    return routeStats.map((r) => ({
      id: `${r.buyExchange}>${r.sellExchange}`,
      pair: `${r.buyExchange}/${r.sellExchange}`,
      route: `${r.buyExchange} → ${r.sellExchange}`,
      netPct: r.avgNetPct,
      maxNetPct: r.maxNetPct,
      maxLatencyMs: -1,
      takerFeeBps: 10,
      legs: 2,
      samples: r.samples,
    }));
  }, [routeStats]);

  const top = useMemo(() => {
    let list = routes.filter((r) => r.netPct > 0.05);
    if (pairFilter !== 'all') list = list.filter((r) => r.pair === pairFilter);
    const min = parseFloat(minNet) || 0.05;
    list = list.filter((r) => r.netPct >= min);
    list.sort((a, b) => {
      if (sortBy === 'netPct') return b.netPct - a.netPct;
      if (sortBy === 'latency') return a.maxLatencyMs - b.maxLatencyMs;
      return a.legs - b.legs;
    });
    return list.slice(0, 15);
  }, [routes, pairFilter, sortBy, minNet]);

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <span className={styles.title}>Top Opportunities</span>
        <div className={styles.filters}>
          <select
            value={pairFilter}
            onChange={(e) => setPairFilter(e.target.value as FilterPair)}
            className={styles.select}
          >
            <option value="all">All routes</option>
            {pairs.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className={styles.select}>
            <option value="netPct">Sort: net %</option>
            <option value="latency">Sort: latency</option>
            <option value="legs">Sort: legs</option>
          </select>
          <input
            type="number"
            step="0.01"
            min="0"
            value={minNet}
            onChange={(e) => setMinNet(e.target.value)}
            className={styles.input}
            title="Min net %"
          />
          <span className={styles.hint}>min %</span>
        </div>
      </div>
      <div className={styles.list}>
        {top.length === 0 && (
          <div className={styles.empty}>No routes above threshold — scanning...</div>
        )}
        {top.map((r) => (
          <div key={r.id} className={styles.row}>
            <span className={styles.pair}>{r.pair}</span>
            <span className={styles.route}>{r.route}</span>
            <span className={styles.net} data-good={r.netPct > 0.15 ? 'true' : undefined}>
              +{r.netPct.toFixed(3)}%
            </span>
            <span className={styles.lat}>
              {r.maxLatencyMs >= 0 ? `${r.maxLatencyMs} ms` : '--'}
            </span>
            <span className={styles.fee}>taker ~{r.takerFeeBps.toFixed(2)} bps</span>
          </div>
        ))}
      </div>
    </div>
  );
}
