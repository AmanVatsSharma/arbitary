'use client';

import { useState } from 'react';
import type { FollowParams, FollowStudy } from '@arb-monitor/shared-types';
import { describeError } from '../../lib/error-messages';
import { sameParams } from '../../lib/follow-form';
import { fmtMoney, fmtSignedMoney } from '../../lib/format';
import {
  copyingSentence,
  DEFAULT_NOTIONAL,
  executableSentence,
  feeChoices,
  moneyAnswer,
  NOTIONALS,
  usdWhole,
  type FeeId,
} from '../../lib/plain-language';
import type { Resource } from '../../lib/use-resource';
import { InlineAlert, Kpi, Panel, SegmentedControl, Skeleton } from '../ui';
import simple from './simple.module.css';

/**
 * "Would copying it make money?" in dollars for one round trip. The fee level is chosen here and
 * applied locally (net = gross minus two fees), so trying another level never asks the server again.
 */
export function WouldItPay({ study, follow }: { study: Resource<FollowStudy>; follow: FollowParams }) {
  const [notional, setNotional] = useState<number>(DEFAULT_NOTIONAL);
  const [feeId, setFeeId] = useState<FeeId>('standard');

  const s = study.data;
  const leader = s?.params.leader ?? follow.leader;
  const follower = s?.params.follower ?? follow.follower;
  const fees = feeChoices(follower);
  const fee = fees.find((f) => f.id === feeId) ?? fees[0];
  const answer = s ? moneyAnswer(s.stats, fee.bpsPerSide, notional) : null;
  const stale = !!s && !sameParams(s.params, follow);

  return (
    <Panel title="Would copying it make money?">
      <p className={simple.copying}>
        {copyingSentence(leader, follower)} {executableSentence(follower)}
      </p>

      <div className={simple.controls}>
        <div>
          <span className={simple.controlLabel}>Trade size (one buy and one sell)</span>
          <SegmentedControl
            ariaLabel="Trade size"
            value={String(notional)}
            onChange={(v) => setNotional(Number(v))}
            options={NOTIONALS.map((n) => ({ value: String(n), label: usdWhole(n) }))}
          />
        </div>
        <div>
          <span className={simple.controlLabel}>Fee on each trade, each way</span>
          <SegmentedControl ariaLabel="Fee level" value={feeId} onChange={setFeeId} options={fees.map((f) => ({ value: f.id, label: f.label }))} />
        </div>
      </div>

      {study.error && !s && <InlineAlert severity="error" title={describeError(study.error).title} detail={describeError(study.error).detail} />}
      {!s && study.loading && (
        <div aria-busy="true" style={{ display: 'grid', gap: 10 }}>
          <Skeleton width="60%" height={20} />
          <Skeleton width="80%" height={14} />
        </div>
      )}

      {answer && answer.kind === 'insufficient' && (
        <p className={simple.notEnough}>
          <strong>{answer.headline}.</strong> {answer.detail}
        </p>
      )}

      {answer && answer.kind !== 'insufficient' && answer.grossUsd !== null && answer.feesUsd !== null && answer.netUsd !== null && (
        <div style={{ opacity: stale ? 0.55 : 1, transition: 'opacity 120ms' }}>
          <div className={simple.tilesBox}>
            <div className={simple.tiles}>
              <Kpi label="Gain before fees" value={fmtSignedMoney(answer.grossUsd)} sub="After the price gap" />
              <Kpi label="Fees paid" value={fmtMoney(answer.feesUsd)} sub="Buy and sell" />
              <Kpi
                label="Result"
                value={fmtSignedMoney(answer.netUsd)}
                tone={answer.kind === 'gain' ? 'buy' : answer.kind === 'loss' || answer.kind === 'no-gain' ? 'sell' : undefined}
                sub="Gain minus fees"
              />
            </div>
          </div>
          <p className={simple.resultLine}>{answer.headline}.</p>
          <p className={simple.change}>
            <strong>What would change that.</strong> {answer.whatWouldChange}
          </p>
          <p className={simple.caveat}>{answer.caveat}</p>
        </div>
      )}
    </Panel>
  );
}
