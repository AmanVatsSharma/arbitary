'use client';

import { memo } from 'react';
import type { LatencyHistoryPoint, LatencySummary } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMsOrDash } from '../../lib/format';
import { latencyToSpark } from '../../lib/sparkline';
import { ExchangeLabel } from '../market/ExchangeLabel';
import { Badge, Panel } from '../ui';
import { healthLabel, healthTone } from './health';
import { Sparkline } from './Sparkline';
import styles from './system.module.css';

interface Props {
  exchange: string;
  summary: LatencySummary | undefined;
  history: LatencyHistoryPoint[] | undefined;
}

function LatencyCardBase({ exchange, summary, history }: Props) {
  return (
    <Panel
      title={<ExchangeLabel exchange={exchange} />}
      actions={<Badge tone={healthTone(summary?.status)}>{summary ? healthLabel(summary.status) : 'Waiting'}</Badge>}
    >
      <div className={`${styles.latValue} num`}>{fmtMsOrDash(summary?.currentLatencyMs)}</div>
      <div className={styles.spark}>
        <Sparkline points={latencyToSpark(history)} label={`${exchangeLabel(exchange)} latency history`} />
      </div>
      <dl className={styles.stats}>
        <div>
          <dt>p50</dt>
          <dd className="num">{fmtMsOrDash(summary?.p50LatencyMs)}</dd>
        </div>
        <div>
          <dt>p95</dt>
          <dd className="num">{fmtMsOrDash(summary?.p95LatencyMs)}</dd>
        </div>
        <div>
          <dt>Uptime</dt>
          <dd className="num">{summary ? `${summary.uptimePct.toFixed(0)}%` : '-'}</dd>
        </div>
      </dl>
    </Panel>
  );
}

export const LatencyCard = memo(LatencyCardBase);
