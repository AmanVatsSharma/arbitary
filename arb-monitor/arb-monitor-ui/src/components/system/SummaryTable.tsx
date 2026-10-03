'use client';

import { memo } from 'react';
import type { LatencySummary } from '@arb-monitor/shared-types';
import { EXCHANGE_ORDER } from '../../lib/exchange-meta';
import { agoLabel, fmtMsOrDash } from '../../lib/format';
import { useDashboardState } from '../../lib/stream-store';
import { ExchangeLabel } from '../market/ExchangeLabel';
import { Badge, Panel } from '../ui';
import table from '../ui/table.module.css';
import { healthLabel, healthTone } from './health';

const NUMERIC_HEADERS = ['Current', 'Avg', 'p50', 'p95', 'Min', 'Max', 'Jitter', 'Uptime', 'Samples'];

function SummaryTableBase() {
  const summary = useDashboardState((s) => s.latencySummary);
  const byExchange = new Map(summary.map((s) => [s.exchange, s]));

  return (
    <Panel title="Exchange latency summary" flush actions={<span className="faint">Rolling window, last 500 probes</span>}>
      <div className={table.wrap}>
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">Exchange</th>
              {NUMERIC_HEADERS.map((h) => (
                <th key={h} scope="col" className={table.n}>
                  {h}
                </th>
              ))}
              <th scope="col">Status</th>
              <th scope="col">Last checked</th>
            </tr>
          </thead>
          <tbody>
            {summary.length === 0 ? (
              <tr>
                <td colSpan={12} className={table.empty}>
                  Waiting for the first probe cycle
                </td>
              </tr>
            ) : (
              EXCHANGE_ORDER.map((key) => {
                const s = byExchange.get(key) as LatencySummary | undefined;
                if (!s) return null;
                return (
                  <tr key={key}>
                    <td>
                      <ExchangeLabel exchange={key} />
                    </td>
                    <td className={table.n}>{fmtMsOrDash(s.currentLatencyMs)}</td>
                    <td className={table.n}>{fmtMsOrDash(s.avgLatencyMs)}</td>
                    <td className={table.n}>{fmtMsOrDash(s.p50LatencyMs)}</td>
                    <td className={table.n}>{fmtMsOrDash(s.p95LatencyMs)}</td>
                    <td className={table.n}>{fmtMsOrDash(s.minLatencyMs)}</td>
                    <td className={table.n}>{fmtMsOrDash(s.maxLatencyMs)}</td>
                    <td className={table.n}>{fmtMsOrDash(s.jitterMs)}</td>
                    <td className={table.n}>{s.uptimePct.toFixed(1)}%</td>
                    <td className={table.n}>{s.samples}</td>
                    <td>
                      <Badge tone={healthTone(s.status)}>{healthLabel(s.status)}</Badge>
                    </td>
                    <td className={table.dim}>{agoLabel(Date.parse(s.lastChecked))}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export const SummaryTable = memo(SummaryTableBase);
