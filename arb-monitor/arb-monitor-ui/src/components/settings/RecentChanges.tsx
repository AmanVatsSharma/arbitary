'use client';

import { useAudit, type AuditEntry } from '../../hooks/useAudit';
import { describeError } from '../../lib/error-messages';
import { fmtUtcDateTime } from '../../lib/format';
import { Badge, InlineAlert, Panel, Skeleton, type Tone } from '../ui';
import table from '../ui/table.module.css';

const ACTION_LABEL: Record<string, string> = {
  'settings.exchange.connect': 'Binance key connected',
  'settings.exchange.disconnect': 'Binance disconnected',
  'settings.limits.update': 'Limits changed',
};

const OUTCOME: Record<AuditEntry['outcome'], { label: string; tone: Tone }> = {
  ok: { label: 'Done', tone: 'neutral' },
  rejected: { label: 'Rejected', tone: 'warn' },
  error: { label: 'Failed', tone: 'sell' },
};

export function RecentChanges() {
  const { data, error, loading } = useAudit();

  return (
    <Panel title="Recent changes" flush>
      {!data && loading && (
        <div style={{ padding: 16 }} aria-busy="true">
          <Skeleton width="70%" height={16} />
        </div>
      )}
      {!data && !loading && error && (
        <div style={{ padding: 16 }}>
          <InlineAlert severity="error" title={describeError(error).title} detail={describeError(error).detail} />
        </div>
      )}
      {data && (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Change</th>
                <th scope="col">Result</th>
                <th scope="col">From</th>
              </tr>
            </thead>
            <tbody>
              {data.length === 0 ? (
                <tr>
                  <td colSpan={4} className={table.empty}>
                    No changes recorded yet.
                  </td>
                </tr>
              ) : (
                data.map((entry) => {
                  const outcome = OUTCOME[entry.outcome] ?? OUTCOME.error;
                  return (
                    <tr key={entry.id}>
                      <td className={table.dim}>{fmtUtcDateTime(entry.at)}</td>
                      <td>{ACTION_LABEL[entry.action] ?? entry.action}</td>
                      <td>
                        <Badge tone={outcome.tone}>{outcome.label}</Badge>
                      </td>
                      <td className={table.dim}>{entry.ip ?? 'Unknown'}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
