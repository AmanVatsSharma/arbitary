'use client';

import { useState } from 'react';
import type { ExchangeType, TraderSettings } from '@arb-monitor/shared-types';
import { saveArbitrageSettings } from '../../hooks/useTrader';
import { ApiError } from '../../lib/api';
import { describeError } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { ALL_EXCHANGES, traderFromForm, traderToForm, type TraderForm } from '../../lib/settings-form';
import { pushToast } from '../../lib/toast-store';
import { Button, Field, InlineAlert } from '../ui';
import { NumberField } from './NumberField';
import styles from './scanner.module.css';

const num = (form: TraderForm, key: keyof TraderForm): number => (typeof form[key] === 'string' ? (String(form[key]).trim() === '' ? NaN : Number(form[key])) : NaN);

/** The trader's limits: how good a gap must be, how much one trade may use, how often, and when it must stop. */
export function TraderSettingsForm({ settings, onSaved }: { settings: TraderSettings; onSaved: () => void }) {
  const [form, setForm] = useState<TraderForm>(() => traderToForm(settings));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof TraderForm>(k: K, v: TraderForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setNum = (k: keyof TraderForm) => (n: number) => set(k, (Number.isNaN(n) ? '' : String(n)) as never);

  async function save() {
    setServerErrors([]);
    const r = traderFromForm(form);
    if (r.ok === false) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await saveArbitrageSettings({ trader: r.update });
      pushToast({ kind: 'success', title: 'Trader limits saved' });
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_settings') setServerErrors(e.message.split(/(?<=\.) /));
      else pushToast({ kind: 'error', title: 'Could not save', detail: describeError(e).detail });
    } finally {
      setSaving(false);
    }
  }

  const toggleExchange = (e: ExchangeType) =>
    set('allowedExchanges', form.allowedExchanges.includes(e) ? form.allowedExchanges.filter((x) => x !== e) : [...form.allowedExchanges, e]);

  return (
    <div className={styles.formBlock}>
      <div className={styles.formGrid}>
        <NumberField id="t-minNet" label="Smallest gap to trade (bps)" hint="After both fees, at the size that would be traded. 8 means 0.08%. Higher is safer against prices moving." value={num(form, 'minNetBps')} onChange={setNum('minNetBps')} error={errors.minNetBps} />
        <NumberField id="t-minProfit" label="Smallest profit per trade (USDT)" hint="Skip a trade that would make less than this." value={num(form, 'minProfitUsd')} onChange={setNum('minProfitUsd')} error={errors.minProfitUsd} />
        <NumberField id="t-maxNotional" label="Most per trade (USDT)" hint="Of buying. A hard cap of 1,000 applies whatever you type." value={num(form, 'maxNotionalUsd')} onChange={setNum('maxNotionalUsd')} error={errors.maxNotionalUsd} />
        <NumberField id="t-perHour" label="Most trades per hour" hint="Live and dry run each have their own count." value={num(form, 'maxTradesPerHour')} onChange={setNum('maxTradesPerHour')} error={errors.maxTradesPerHour} />
        <NumberField id="t-dailyLoss" label="Stop at a loss of (USDT a day)" hint="Realised loss in one UTC day. The trader switches itself off." value={num(form, 'maxDailyLossUsd')} onChange={setNum('maxDailyLossUsd')} error={errors.maxDailyLossUsd} />
        <NumberField id="t-cooldown" label="Wait between trades on a route (seconds)" hint="A gap that was traded must also close and reopen before it is traded again." value={num(form, 'cooldownSec')} onChange={setNum('cooldownSec')} error={errors.cooldownSec} />
      </div>

      <Field label="Exchanges the trader may use" htmlFor="t-ex" error={errors.allowedExchanges}>
        <div className={styles.chips} role="group" aria-label="Allowed exchanges" id="t-ex">
          {ALL_EXCHANGES.map((e) => (
            <button key={e} type="button" className={form.allowedExchanges.includes(e) ? styles.chipOn : styles.chip} aria-pressed={form.allowedExchanges.includes(e)} onClick={() => toggleExchange(e)}>
              {exchangeLabel(e)}
            </button>
          ))}
        </div>
      </Field>

      <div className={styles.formGrid}>
        <Field label="Only trade these pairs" htmlFor="t-allow" hint="One per line or separated by commas, like GMTUSDT. Empty means any pair.">
          <textarea id="t-allow" className={styles.textarea} rows={4} value={form.allowSymbols} onChange={(e) => set('allowSymbols', e.target.value)} />
        </Field>
        <Field label="Never trade these pairs" htmlFor="t-block" hint="Always wins over the list on the left.">
          <textarea id="t-block" className={styles.textarea} rows={4} value={form.blockSymbols} onChange={(e) => set('blockSymbols', e.target.value)} />
        </Field>
      </div>

      {serverErrors.length > 0 && <InlineAlert severity="error" title="The server did not accept these numbers" detail={serverErrors.join(' ')} />}
      <div className={styles.formActions}>
        <Button variant="primary" loading={saving} onClick={() => void save()}>
          Save limits
        </Button>
        <Button variant="ghost" onClick={() => { setForm(traderToForm(settings)); setErrors({}); setServerErrors([]); }} disabled={saving}>
          Undo changes
        </Button>
      </div>
    </div>
  );
}
