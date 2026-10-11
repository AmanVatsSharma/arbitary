'use client';

import { useState } from 'react';
import type { TraderState } from '@arb-monitor/shared-types';
import { setTraderMode, haltTrader, useTraderSummary, useTraderTrades } from '../../hooks/useTrader';
import { ApiError } from '../../lib/api';
import { describeError } from '../../lib/error-messages';
import { downloadServerCsv } from '../../lib/download';
import { fmtSignedMoney, fmtUtcDateTime } from '../../lib/format';
import { modeDescription, modeLabel, skipLines, summarizeToday } from '../../lib/trader-format';
import { pushToast } from '../../lib/toast-store';
import { Badge, Button, EmptyState, InlineAlert, Kpi, Panel, SegmentedControl, Skeleton } from '../ui';
import { Zap } from '../ui/icons';
import { LiveDialog } from './LiveDialog';
import styles from './scanner.module.css';
import { TradesTable } from './TradesTable';
import { TraderSettingsForm } from './TraderSettingsForm';

/**
 * The auto-trader: switch it between off, dry run and live (live asks for typed words), see why it is or is not
 * trading, what it has made, set its limits, and read every trade. The stop button is always one click away.
 */
export function TraderTab({ state, onChanged }: { state: TraderState | null; onChanged: () => void }) {
  const [tradeMode, setTradeMode] = useState<'all' | 'dry_run' | 'live'>('all');
  const trades = useTraderTrades(tradeMode, 100);
  const summary = useTraderSummary(24);
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await work();
      if (done) pushToast({ kind: 'success', title: done });
      onChanged();
    } catch (e) {
      pushToast({ kind: 'error', title: describeError(e).title, detail: describeError(e).detail });
    } finally {
      setBusy(false);
    }
  }

  async function goLive(words: string) {
    setBusy(true);
    setLiveError(null);
    try {
      await setTraderMode('live', words);
      pushToast({ kind: 'success', title: 'Live trading is on', detail: 'Real orders will be sent when a gap pays.' });
      setLiveOpen(false);
      onChanged();
    } catch (e) {
      setLiveError(e instanceof ApiError ? e.message : describeError(e).detail);
    } finally {
      setBusy(false);
    }
  }

  if (!state) {
    return (
      <div className={styles.pad}>
        <Skeleton height={14} />
        <Skeleton height={14} width="60%" />
      </div>
    );
  }

  const mode = state.mode;
  const dry = summarizeToday(summary.data?.rows ?? [], 'dry_run');
  const live = summarizeToday(summary.data?.rows ?? [], 'live');
  const skips = skipLines(state.counters.skipped);
  const t = state.settings.trader;

  return (
    <div className={styles.stack}>
      {state.haltedReason && mode === 'off' && (
        <InlineAlert severity="error" title="The trader stopped" detail={`${state.haltedReason}${state.haltedAt ? ` (${fmtUtcDateTime(state.haltedAt)})` : ''}`} />
      )}
      {!state.allowed && <InlineAlert severity="warning" title="Auto-trading is switched off on this server" detail="The server owner has set AUTOTRADE_ENABLED=false. Nothing can be switched on from here." />}

      <Panel
        title="Auto-trader"
        actions={<Badge tone={mode === 'live' ? 'sell' : mode === 'dry_run' ? 'accent' : 'neutral'}>{modeLabel(mode)}</Badge>}
      >
        <p className={styles.modeText}>{modeDescription(mode)}</p>
        <div className={styles.modeRow}>
          <SegmentedControl
            ariaLabel="Trader mode"
            value={mode}
            onChange={(m) => {
              if (m === 'live') {
                setLiveError(null);
                setLiveOpen(true);
              } else void run(() => setTraderMode(m), m === 'off' ? 'Auto-trader is off' : 'Dry run started');
            }}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'dry_run', label: 'Dry run', disabled: !state.allowed },
              { value: 'live', label: 'Live', disabled: !state.allowed },
            ]}
          />
          {mode !== 'off' && (
            <Button variant="danger" loading={busy} onClick={() => void run(() => haltTrader(), 'Stopped')}>
              Stop now
            </Button>
          )}
          {state.armedSince && mode !== 'off' && <span className={styles.armed}>Running since {fmtUtcDateTime(state.armedSince)}</span>}
        </div>
        {mode === 'off' && !state.haltedReason && <p className={styles.hint}>Start with a dry run: it makes the same decisions and shows what the trader would have made, without sending any order.</p>}
      </Panel>

      <div className={styles.kpis}>
        <Kpi label="Dry run, 24 h" value={fmtSignedMoney(dry.profitUsd)} tone={dry.trades === 0 ? undefined : dry.profitUsd >= 0 ? 'buy' : 'sell'} sub={`${dry.trades} simulated trades${dry.winRatePct === null ? '' : `, ${dry.winRatePct.toFixed(0)}% won`}`} />
        <Kpi label="Live, 24 h" value={fmtSignedMoney(live.profitUsd)} tone={live.trades === 0 ? undefined : live.profitUsd >= 0 ? 'buy' : 'sell'} sub={`${live.trades} real trades${live.avgLatencyMs === null ? '' : `, ${Math.round(live.avgLatencyMs)} ms each`}`} />
        <Kpi label="This hour" value={`${state.tradesLastHour} of ${t.maxTradesPerHour}`} sub="trades in the current mode" />
        <Kpi label="Gaps considered" value={String(state.counters.considered)} sub={`${state.counters.traded} traded since it started`} />
      </div>

      <Panel title="Why it is, or is not, trading">
        {state.lastDecision ? (
          <p className={styles.last}>
            Last look: <strong>{state.lastDecision.symbol}</strong>, {state.lastDecision.action === 'trade' ? `traded (${state.lastDecision.reason})` : `skipped (${state.lastDecision.reason.replace(/_/g, ' ')})`}, {fmtUtcDateTime(state.lastDecision.at)}.
          </p>
        ) : (
          <p className={styles.hint}>{mode === 'off' ? 'Switched off, so it looks at nothing.' : 'Nothing looked at yet.'}</p>
        )}
        {skips.length > 0 ? (
          <ul className={styles.skipList}>
            {skips.map((s) => (
              <li key={s.reason}>
                <span className={styles.skipCount}>{s.count}</span> {s.label}
              </li>
            ))}
          </ul>
        ) : (
          mode !== 'off' && <p className={styles.hint}>No gap has been turned down yet.</p>
        )}
      </Panel>

      <Panel title="Limits">
        <TraderSettingsForm key={JSON.stringify(state.settings.trader)} settings={state.settings.trader} onSaved={onChanged} />
      </Panel>

      <Panel
        title="Trades"
        flush
        actions={
          <div className={styles.rowActions}>
            <SegmentedControl
              ariaLabel="Which trades"
              value={tradeMode}
              onChange={setTradeMode}
              options={[
                { value: 'all', label: 'All' },
                { value: 'dry_run', label: 'Dry run' },
                { value: 'live', label: 'Live' },
              ]}
            />
            <Button variant="secondary" size="sm" onClick={() => void downloadServerCsv('trades', 168).catch((e: Error) => pushToast({ kind: 'error', title: 'Download failed', detail: e.message }))}>
              Download CSV
            </Button>
          </div>
        }
      >
        {!trades.data && trades.loading ? (
          <div className={styles.pad}>
            <Skeleton height={14} />
            <Skeleton height={14} width="70%" />
          </div>
        ) : trades.data && trades.data.length > 0 ? (
          <TradesTable trades={trades.data} />
        ) : (
          <EmptyState icon={Zap} title="No trades yet" detail={mode === 'off' ? 'Start a dry run to see what the trader would have done.' : 'It trades only a gap that still pays after fees at the size the order books allow, so it can take a while.'} />
        )}
      </Panel>

      <p className={styles.hint}>
        A dry run uses the order books as they are when it looks, but it does not use them up, so it can look a little better than live would. The fees in every figure are the ones on the Settings tab: set them to what your accounts really pay.
      </p>

      <LiveDialog open={liveOpen} state={state} busy={busy} error={liveError} onClose={() => setLiveOpen(false)} onConfirm={(w) => void goLive(w)} />
    </div>
  );
}
