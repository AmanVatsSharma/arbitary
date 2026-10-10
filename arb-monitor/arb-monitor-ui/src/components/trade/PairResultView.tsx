'use client';

import type { PairResult } from '@arb-monitor/shared-types';
import { ApiError } from '../../lib/api';
import { describeError, isOutcomeUncertain } from '../../lib/error-messages';
import { describeLeg, outcomeHeadline } from '../../lib/pair-ui';
import { Badge, Button, InlineAlert, type Tone } from '../ui';
import { CircleCheck, TriangleAlert } from '../ui/icons';
import styles from './trade.module.css';

const LEG_TONE: Record<PairResult['legs']['buy']['state'], Tone> = {
  filled: 'buy',
  partial: 'warn',
  open: 'warn',
  unconfirmed: 'warn',
  failed: 'sell',
  not_sent: 'neutral',
};
const LEG_LABEL: Record<PairResult['legs']['buy']['state'], string> = {
  filled: 'Filled',
  partial: 'Partly filled',
  open: 'Open',
  unconfirmed: 'Not confirmed',
  failed: 'Refused',
  not_sent: 'Not sent',
};

/** Shows exactly what the server answered for a two-leg order: what filled, what is left over, and what to do next. */
export function PairResultView({
  pair,
  error,
  onReset,
  onCloseExposure,
}: {
  pair: PairResult | null;
  error: ApiError | null;
  onReset: () => void;
  /** The closing order, with the market it is in, so it is never placed on whatever symbol the page shows by then. */
  onCloseExposure: (close: { exchange: string; side: 'buy' | 'sell'; size: number; symbol: string }) => void;
}) {
  if (pair) {
    const ok = pair.outcome === 'filled_both';
    return (
      <div>
        <div className={ok ? styles.resultHead : `${styles.resultHead} ${styles.resultHeadWarn}`}>
          {ok ? <CircleCheck size={18} aria-hidden /> : <TriangleAlert size={18} aria-hidden />}
          {outcomeHeadline(pair.outcome)}
        </div>

        <ul className={styles.legList} aria-label="What happened to each order">
          {(['buy', 'sell'] as const).map((side) => {
            const l = pair.legs[side];
            return (
              <li key={side} className={styles.legRow}>
                <Badge tone={LEG_TONE[l.state]}>{LEG_LABEL[l.state]}</Badge>
                <span>{describeLeg(l)}</span>
              </li>
            );
          })}
        </ul>

        {pair.expectedNetBps !== null && (
          <p className={styles.fineprint}>Expected result at the quotes used before sending: {pair.expectedNetBps.toFixed(2)} bps after both fees.</p>
        )}

        {pair.autoClose && (
          <div className={styles.alertGap}>
            {pair.autoClose.sent ? (
              <InlineAlert severity="info" title="Closed automatically" detail="The leftover was reversed with a market order, as you chose. Check the fills below for the price it got." />
            ) : (
              <InlineAlert
                severity="error"
                title="The automatic closing order did not go through"
                detail={`${pair.autoClose.error?.message ?? 'It was refused.'} What is left over is still open, see below.`}
              />
            )}
          </div>
        )}

        {pair.exposure && (
          <div className={styles.exposureBox} role="alert">
            <div className={styles.exposureHead}>
              <TriangleAlert size={16} aria-hidden />
              {pair.exposure.uncertain ? 'Check the exchanges before doing anything else' : 'You are exposed to the price'}
            </div>
            <p>{pair.exposure.description}</p>
            {pair.exposure.close && (
              <Button variant="primary" onClick={() => onCloseExposure({ ...pair.exposure!.close!, symbol: pair.symbol })}>
                Review the closing order
              </Button>
            )}
          </div>
        )}

        <div className={styles.resultActions}>
          <Button variant={pair.exposure ? 'ghost' : 'primary'} onClick={onReset}>
            New two-leg order
          </Button>
        </div>
      </div>
    );
  }

  if (error) {
    const shown = describeError(error);
    const unknown = isOutcomeUncertain(error);
    return (
      <div>
        <InlineAlert
          severity={unknown ? 'warning' : shown.severity}
          title={unknown ? 'Order status unknown' : shown.title}
          detail={
            unknown
              ? `${shown.detail} Either order may already have reached its exchange. Check your open orders and trade history on both exchanges before placing anything else.`
              : `${shown.detail} Nothing was sent.`
          }
          action={shown.action}
        />
        <div className={styles.resultActions}>
          <Button variant={unknown ? 'secondary' : 'primary'} onClick={onReset}>
            {unknown ? 'I have checked both exchanges' : 'Back to the ticket'}
          </Button>
        </div>
      </div>
    );
  }
  return null;
}
