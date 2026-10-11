'use client';

import { useEffect, useState } from 'react';
import type { TraderState } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoney } from '../../lib/format';
import { Button, Dialog, Field, Input, InlineAlert } from '../ui';
import { CircleCheck, CircleX } from '../ui/icons';
import styles from './scanner.module.css';

export const LIVE_WORDS = 'TRADE LIVE';

/**
 * The step before real orders. It says what will happen, shows which exchanges can actually trade right now, repeats the
 * limits that will apply, and needs the exact words typed: a click is not enough to start spending money.
 */
export function LiveDialog({
  open,
  state,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  state: TraderState | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (words: string) => void;
}) {
  const [typed, setTyped] = useState('');
  useEffect(() => {
    if (open) setTyped('');
  }, [open]);

  const t = state?.settings.trader;
  const allowed = new Set(t?.allowedExchanges ?? []);
  const usable = state ? state.readiness.filter((r) => allowed.has(r.exchange) && r.enabled && r.connected) : [];
  const canArm = usable.length >= 2;

  return (
    <Dialog
      open={open}
      title="Switch on live trading?"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" loading={busy} disabled={typed !== LIVE_WORDS || !canArm} onClick={() => onConfirm(typed)}>
            Start live trading
          </Button>
        </>
      }
    >
      <div className={styles.liveBody}>
        <p>
          The trader will send <strong>real orders</strong> to your exchanges, by itself, whenever it finds a gap that still pays after fees. You can lose money: a price can move between the two legs, and fees are paid
          on every trade. It stops itself when a trade leaves a position open, after three failed attempts in a row, or at your daily loss limit. The stop button always works.
        </p>

        <ul className={styles.readyList} aria-label="Exchanges that can trade right now">
          {(state?.readiness ?? []).map((r) => {
            const ok = allowed.has(r.exchange) && r.enabled && r.connected;
            return (
              <li key={r.exchange} className={ok ? styles.readyOk : styles.readyNo}>
                {ok ? <CircleCheck size={16} aria-hidden /> : <CircleX size={16} aria-hidden />}
                <span>
                  <strong>{exchangeLabel(r.exchange)}</strong>:{' '}
                  {!allowed.has(r.exchange) ? 'not in your allowed list' : !r.connected ? 'no key connected' : !r.enabled ? 'orders are switched off on the server' : r.usdtFree !== null ? `ready, ${fmtMoney(r.usdtFree)} USDT free` : 'ready'}
                </span>
              </li>
            );
          })}
        </ul>
        {!canArm && <InlineAlert severity="warning" title="Fewer than two exchanges can trade" detail="Connect your keys in Settings and ask the server owner to enable the exchanges. Until then, use the dry run." />}

        {t && (
          <p className={styles.liveLimits}>
            Limits in force: at most {fmtMoney(t.maxNotionalUsd)} per trade, {t.maxTradesPerHour} trades an hour, stops at a {fmtMoney(t.maxDailyLossUsd)} loss for the day. Your order limits in Settings (per order and per day) also apply to every order.
            Each trade needs the coin already held on the exchange it sells on, and USDT on the one it buys on.
          </p>
        )}

        <Field label={`Type ${LIVE_WORDS} to confirm`} htmlFor="live-confirm" error={error ?? undefined}>
          <Input id="live-confirm" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} invalid={!!error} />
        </Field>
      </div>
    </Dialog>
  );
}
