'use client';

import type { LeadLagOverview, VenueFeedHealth } from '@arb-monitor/shared-types';
import { exchangeColor, exchangeLabel } from '../../lib/exchange-meta';
import { fmtGapMs, fmtQuoteAge } from '../../lib/leadlag-format';
import { Panel, StatusDot, type Tone } from '../ui';
import table from '../ui/table.module.css';
import styles from './matrix.module.css';

const STATE: Record<VenueFeedHealth['state'], { label: string; tone: Tone }> = {
  live: { label: 'Live', tone: 'accent' },
  connecting: { label: 'Connecting', tone: 'neutral' },
  reconnecting: { label: 'Reconnecting', tone: 'warn' },
  stale: { label: 'Stale', tone: 'warn' },
  down: { label: 'Down', tone: 'sell' },
};

/** The raw feeds behind every number on this page: how fast each venue publishes, and how fine its timing is. */
export function FeedHealth({ overview }: { overview: LeadLagOverview }) {
  return (
    <Panel
      title="Data feeds"
      flush
      footer="Each venue's public best bid/ask stream, received at this server. Timing resolution is how finely a feed can place a move in time: a venue that batches its updates blurs any comparison involving it."
    >
      <div className={table.wrap}>
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">Venue</th>
              <th scope="col">Status</th>
              <th scope="col">Feed</th>
              <th scope="col" className={table.n} title="Price changes per second in the analysis window">
                Price changes / s
              </th>
              <th scope="col" className={table.n} title="Typical and slowest-5% gap between price changes">
                Gap p50 / p95
              </th>
              <th scope="col" className={table.n} title="The finest timing this feed can resolve">
                Timing resolution
              </th>
              <th scope="col" className={table.n} title="Receive time minus the exchange's own quote timestamp, including clock difference. Only shown where the feed stamps quotes.">
                Quote age on arrival
              </th>
              <th scope="col" className={table.n} title="Current bid-ask spread">
                Spread
              </th>
              <th scope="col" className={table.n}>
                Reconnects
              </th>
            </tr>
          </thead>
          <tbody>
            {overview.feeds.map((f) => (
              <tr key={f.venue}>
                <td>
                  <span className={styles.head}>
                    <span className={styles.swatch} style={{ background: exchangeColor(f.venue) }} aria-hidden />
                    {exchangeLabel(f.venue)}
                  </span>
                </td>
                <td>
                  <StatusDot tone={STATE[f.state].tone}>{STATE[f.state].label}</StatusDot>
                </td>
                <td className={table.dim}>{f.channel}</td>
                <td className={table.n}>{f.ticksPerSec.toFixed(1)}</td>
                <td className={table.n}>
                  {fmtGapMs(f.medianGapMs)} / {fmtGapMs(f.p95GapMs)}
                </td>
                <td className={table.n}>{fmtGapMs(f.resolutionMs)}</td>
                <td className={table.n} title={fmtQuoteAge(f.exchangeStampLagMs).note}>
                  {fmtQuoteAge(f.exchangeStampLagMs).text}
                </td>
                <td className={table.n}>{f.spreadBps === null ? '-' : `${f.spreadBps.toFixed(3)} bps`}</td>
                <td className={table.n}>{f.reconnects}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
