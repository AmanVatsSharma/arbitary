'use client';

import type { HistoryPair } from '@arb-monitor/shared-types';
import { useHistoryPairs } from '../../hooks/useHistory';
import { describeError } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal, fmtMoney, fmtSignedMoney } from '../../lib/format';
import { netTone, pairStatusLabel, sourceLabel } from '../../lib/history-format';
import { Badge, EmptyState, InlineAlert, Skeleton } from '../ui';
import { History } from '../ui/icons';
import table from '../ui/table.module.css';
import styles from './history.module.css';

const timeOf = (ms: number): string => new Date(ms).toISOString().slice(11, 19);

const PAIR_TONE = { complete: 'buy', exposed: 'warn', failed: 'neutral', open: 'accent' } as const;

/** What a left-over position is: "0.0004 BTC bought and not sold" or the reverse. */
function leftOver(p: HistoryPair): string {
  const coin = (p.symbol ?? '').replace(/USDT$/, '') || 'coin';
  const qty = fmtDecimal(Math.abs(p.exposedQty));
  return p.exposedQty > 0 ? `${qty} ${coin} bought and not sold` : `${qty} ${coin} sold and not bought`;
}

/**
 * Buy-and-sell pairs of one day (the two-leg ticket and the auto-trader): what each side traded, the fees and the result.
 * It loads its own day, so mount it with key={day}.
 * Only a complete pair is a result; one that left coin on a single exchange is shown as that, not as a profit or a loss.
 */
export function PairsPanel({ day }: { day: string }) {
  const res = useHistoryPairs(day);
  const pairs = res.data;
  const error = res.error ? describeError(res.error).detail : null;
  if (error && !pairs) {
    return (
      <div className={styles.pad}>
        <InlineAlert severity="error" title="The pairs could not be loaded" detail={error} />
      </div>
    );
  }
  if (!pairs) {
    return (
      <div className={styles.pad}>
        <Skeleton height={14} />
        <Skeleton height={14} width="70%" />
      </div>
    );
  }
  if (pairs.length === 0) {
    return <EmptyState icon={History} title="No buy-and-sell pairs on this day" detail="A pair is two orders sent together, a buy on one exchange and a sell on another, from the two-leg ticket or the auto-trader." />;
  }

  return (
    <div className={table.wrap}>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">Time (UTC)</th>
            <th scope="col">Pair</th>
            <th scope="col">Bought on</th>
            <th scope="col">Sold on</th>
            <th scope="col" className={table.n}>
              Bought
            </th>
            <th scope="col" className={table.n}>
              Sold
            </th>
            <th scope="col" className={table.n}>
              Fees
            </th>
            <th scope="col" className={table.n}>
              Result
            </th>
            <th scope="col">State</th>
            <th scope="col">Came from</th>
          </tr>
        </thead>
        <tbody>
          {pairs.map((p) => {
            const tone = p.status === 'complete' ? netTone(p.netUsd) : undefined;
            return (
              <tr key={p.id}>
                <td className={table.dim}>{timeOf(p.at)}</td>
                <td>{p.symbol ?? '-'}</td>
                <td>{p.buyExchange ? exchangeLabel(p.buyExchange) : '-'}</td>
                <td>{p.sellExchange ? exchangeLabel(p.sellExchange) : '-'}</td>
                <td className={table.n}>{p.buyUsd > 0 ? fmtMoney(p.buyUsd) : '-'}</td>
                <td className={table.n}>{p.sellUsd > 0 ? fmtMoney(p.sellUsd) : '-'}</td>
                <td className={table.n}>{p.buyUsd > 0 || p.sellUsd > 0 ? fmtMoney(p.feesUsd) : '-'}</td>
                <td className={`${table.n}${tone ? ` ${tone}` : ''}`}>{p.status === 'complete' ? fmtSignedMoney(p.netUsd) : '-'}</td>
                <td>
                  <Badge tone={PAIR_TONE[p.status]}>{pairStatusLabel(p.status)}</Badge>
                  {p.status === 'exposed' && <div className={styles.note}>{leftOver(p)}</div>}
                </td>
                <td className={table.dim}>{sourceLabel(p.source)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
