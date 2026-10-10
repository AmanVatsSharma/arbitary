'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { ScanOpportunity, ShadowRecord } from '@arb-monitor/shared-types';
import { useScanOpportunities, useScannerStatus, useShadow } from '../../hooks/useScanner';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoneyWhole, fmtSignedMoney, fmtUtcDateTime } from '../../lib/format';
import { fmtInstrumentPrice } from '../../lib/instruments';
import { flagChip, flagLabel, fmtBps, lifetimeLabel, minVolume, rttLabel } from '../../lib/scanner-format';
import { buildTradeHref } from '../../lib/trade-params';
import { Badge, EmptyState, InlineAlert, Kpi, PageHeader, Panel, Skeleton } from '../ui';
import { Zap } from '../ui/icons';
import table from '../ui/table.module.css';
import styles from './scanner.module.css';

const ROWS = 50;

type Filter = 'clean' | 'all';

const age = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

function LiveTable({ items, filter }: { items: ScanOpportunity[]; filter: Filter }) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={Zap}
        title={filter === 'clean' ? 'No clean gap close to profitable right now' : 'No gaps to show'}
        detail="Most pairs have a gap smaller than the fees. That is normal: the scanner keeps looking every 3 seconds."
      />
    );
  }
  return (
    <div className={table.wrap}>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">Pair</th>
            <th scope="col">Buy on</th>
            <th scope="col" className={table.n}>
              Ask
            </th>
            <th scope="col">Sell on</th>
            <th scope="col" className={table.n}>
              Bid
            </th>
            <th scope="col" className={table.n}>
              Gap
            </th>
            <th scope="col" className={table.n}>
              After fees
            </th>
            <th scope="col" className={table.n}>
              Size
            </th>
            <th scope="col" className={table.n}>
              Profit at size
            </th>
            <th scope="col" className={table.n}>
              24h volume
            </th>
            <th scope="col" className={table.n}>
              Age
            </th>
            <th scope="col">Notes</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => {
            const vol = minVolume(i.buyVolume24hUsd, i.sellVolume24hUsd);
            return (
              <tr key={`${i.symbol}-${i.buyExchange}-${i.sellExchange}`}>
                <td>
                  <Link href={buildTradeHref(i.buyExchange, i.symbol)} className={styles.pairLink}>
                    {i.symbol}
                  </Link>
                </td>
                <td>{exchangeLabel(i.buyExchange)}</td>
                <td className={table.n}>{fmtInstrumentPrice(i.buyAsk)}</td>
                <td>{exchangeLabel(i.sellExchange)}</td>
                <td className={table.n}>{fmtInstrumentPrice(i.sellBid)}</td>
                <td className={table.n}>{fmtBps(i.grossBps)}</td>
                <td className={`${table.n} ${i.netBps > 0 ? 'buy' : 'sell'}`}>{fmtBps(i.netBps)}</td>
                <td className={table.n}>{i.sizing ? `${fmtMoneyWhole(i.sizing.notionalUsd)}${i.sizing.cappedByLimit ? '+' : ''}` : '-'}</td>
                <td className={`${table.n} ${i.sizing ? 'buy' : ''}`}>{i.sizing ? fmtSignedMoney(i.sizing.netProfitUsd) : '-'}</td>
                <td className={table.n}>{vol === null ? '-' : fmtMoneyWhole(vol)}</td>
                <td className={table.n}>{age(i.worstAgeMs)}</td>
                <td>
                  <span className={styles.flags}>
                    {i.flags.map((f) => (
                      <span key={f} title={flagLabel(f)}>
                        <Badge tone="warn">{flagChip(f)}</Badge>
                      </span>
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ShadowTable({ rows, open, scanMs }: { rows: ShadowRecord[]; open: boolean; scanMs: number }) {
  return (
    <div className={table.wrap}>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">Pair</th>
            <th scope="col">Route</th>
            <th scope="col">First seen (UTC)</th>
            <th scope="col" className={table.n}>
              Stayed open
            </th>
            <th scope="col" className={table.n}>
              Best gap after fees
            </th>
            <th scope="col" className={table.n}>
              Size
            </th>
            <th scope="col" className={table.n}>
              Would have made
            </th>
            <th scope="col" className={table.n}>
              Order delay
            </th>
            <th scope="col">{open ? 'State' : 'Outlived the delay'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const delay = r.buyRttMs !== null && r.sellRttMs !== null ? Math.max(r.buyRttMs, r.sellRttMs) : null;
            return (
              <tr key={r.id}>
                <td>{r.symbol}</td>
                <td className={table.dim}>
                  {exchangeLabel(r.buyExchange)} to {exchangeLabel(r.sellExchange)}
                </td>
                <td className={table.dim}>{fmtUtcDateTime(r.openedAt)}</td>
                <td className={table.n}>{lifetimeLabel(r.lifetimeMs, scanMs)}</td>
                <td className={`${table.n} buy`}>{fmtBps(r.peakNetBps)}</td>
                <td className={table.n}>{r.sizedNotionalUsd === null ? '-' : fmtMoneyWhole(r.sizedNotionalUsd)}</td>
                <td className={table.n}>{r.expectedProfitUsd === null ? '-' : fmtSignedMoney(r.expectedProfitUsd)}</td>
                <td className={table.n}>{rttLabel(r.buyRttMs, r.sellRttMs)}</td>
                <td>{open ? <Badge tone="accent">open now</Badge> : delay === null ? '-' : r.lifetimeMs === 0 ? 'cannot tell' : r.lifetimeMs > delay ? 'yes' : 'no'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The arbitrage page: every USDT pair on two or more exchanges, ranked by the gap that is left after taker fees on both
 * legs, with the order-book size and profit for the profitable ones, and a ledger of the gaps the scanner has seen
 * open. Read-only: it places nothing.
 */
export function ScannerClient() {
  const [filter, setFilter] = useState<Filter>('clean');
  const scan = useScanOpportunities({ limit: ROWS, minNetBps: filter === 'clean' ? -30 : -1000, includeFlagged: filter === 'all' });
  const shadow = useShadow(100);
  const status = useScannerStatus();

  // The list is polled; a changed filter should not wait for the next poll.
  useEffect(() => {
    void scan.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const s = shadow.data?.summary;
  const scanMs = status.data?.scanIntervalMs ?? s?.scanIntervalMs ?? 3000;
  const fees = status.data ? Object.entries(status.data.feeBps).map(([ex, bps]) => `${exchangeLabel(ex)} ${(bps / 100).toFixed(2)}%`).join(', ') : '';
  const bestClean = scan.data?.items.find((i) => i.flags.length === 0)?.netBps ?? null;

  return (
    <>
      <PageHeader
        title="Arbitrage"
        description="Every USDT pair listed on two or more exchanges, ranked by what is left of the price gap after taker fees on both sides. Read-only: nothing on this page places an order."
      />

      <div className={styles.stack}>
      {status.data && !status.data.enabled && <InlineAlert severity="warning" title="The scanner is switched off on this server" detail="Set SCANNER_ENABLED to true to turn it on." />}

      <div className={styles.kpis}>
        <Kpi label="Pairs compared" value={scan.data ? String(scan.data.symbolsScanned) : '-'} sub="on two or more exchanges" />
        <Kpi label="Profitable now" value={scan.data ? String(scan.data.profitableNow) : '-'} tone={scan.data && scan.data.profitableNow > 0 ? 'buy' : undefined} sub="after fees, no warning flags" />
        <Kpi label="Best clean gap" value={bestClean === null ? '-' : fmtBps(bestClean)} tone={bestClean === null ? undefined : bestClean > 0 ? 'buy' : 'sell'} sub="after fees" />
        <Kpi label="Gaps seen in 24 h" value={s ? String(s.count + s.openNow) : '-'} sub={s ? `${s.openNow} open now` : undefined} />
        <Kpi label="Longest stayed open" value={s ? lifetimeLabel(s.longestLifetimeMs, scanMs) : '-'} sub={s && s.medianLifetimeMs !== null ? `median ${lifetimeLabel(s.medianLifetimeMs, scanMs)}` : undefined} />
        <Kpi label="Would have made" value={s ? fmtSignedMoney(s.hypotheticalProfitUsd) : '-'} sub="last 24 h, not real" />
      </div>

      <Panel
        title="Live gaps"
        actions={
          <div className={styles.filter} role="group" aria-label="Which rows to show">
            <button type="button" className={filter === 'clean' ? styles.filterOn : ''} aria-pressed={filter === 'clean'} onClick={() => setFilter('clean')}>
              Clean only
            </button>
            <button type="button" className={filter === 'all' ? styles.filterOn : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              Include warnings
            </button>
          </div>
        }
        flush
      >
        {!scan.data && scan.loading ? (
          <div className={styles.pad}>
            <Skeleton height={14} />
            <Skeleton height={14} />
            <Skeleton height={14} width="70%" />
          </div>
        ) : !scan.data ? (
          <div className={styles.pad}>
            <InlineAlert severity="error" title="The scanner did not answer" detail="Try again in a moment." />
          </div>
        ) : scan.data.at === 0 ? (
          <EmptyState icon={Zap} title="The first scan has not finished yet" detail="Prices for every pair are loading. This takes a few seconds after the server starts." />
        ) : (
          <LiveTable items={scan.data.items} filter={filter} />
        )}
      </Panel>

      <Panel title="Gaps the scanner has seen" flush>
        {shadow.data && shadow.data.open.length > 0 && (
          <>
            <h3 className={styles.sub}>Open right now</h3>
            <ShadowTable rows={shadow.data.open} open scanMs={scanMs} />
          </>
        )}
        <h3 className={styles.sub}>Closed, last 24 hours</h3>
        {!shadow.data && shadow.loading ? (
          <div className={styles.pad}>
            <Skeleton height={14} />
            <Skeleton height={14} width="60%" />
          </div>
        ) : shadow.data && shadow.data.recent.length > 0 ? (
          <ShadowTable rows={shadow.data.recent} open={false} scanMs={scanMs} />
        ) : (
          <EmptyState icon={Zap} title="Nothing recorded yet" detail="A gap is recorded when it becomes profitable after fees and has no warning. They are rare, so check back after a while." />
        )}
        {s && s.count > 0 && (
          <p className={styles.summaryLine}>
            {s.seenMoreThanOnce} of {s.count} stayed open for more than one scan. {s.outlivedRoundTrip} of {s.count} outlasted the delay of an order to both exchanges.
          </p>
        )}
      </Panel>

      <div className={styles.notes}>
        <h2>How to read this</h2>
        <ul>
          <li>
            <strong>After fees</strong> is the price gap minus the taker fee on both sides{fees ? ` (${fees})` : ''}. Positive means a profit at those fees; most pairs are negative.
          </li>
          <li>
            <strong>Size and profit</strong> come from walking both order books level by level, up to {status.data ? fmtMoneyWhole(status.data.limits.maxNotionalUsd) : 'the per-order cap'} of buying. A wide gap on thin
            books is worth cents.
          </li>
          <li>
            <strong>Warnings</strong> are shown, never hidden silently: a gap of hundreds of percent is almost always the same ticker on two different assets, or an illiquid market.
          </li>
          <li>
            <strong>Time</strong> is measured by scans every {Math.round(scanMs / 1000)} seconds, so a gap seen once lived under {Math.round(scanMs / 1000)} seconds. Orders from this server take 13 to 140 ms to reach the exchanges, so a gap that
            stays open for tens of seconds is not a race, but one that closes within a second would be.
          </li>
          <li>
            Everything on this page is what the scanner <em>saw</em>. It is not a trade, and it is not proof a trade would have filled at those prices.
          </li>
        </ul>
      </div>
      </div>
    </>
  );
}
