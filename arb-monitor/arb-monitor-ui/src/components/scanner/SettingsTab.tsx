'use client';

import { useState } from 'react';
import type { ScannerSettings } from '@arb-monitor/shared-types';
import { saveArbitrageSettings } from '../../hooks/useTrader';
import { ApiError } from '../../lib/api';
import { describeError } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { ALL_EXCHANGES, scannerFromForm, scannerToForm, STANDARD_FEES, type ScannerForm } from '../../lib/settings-form';
import { pushToast } from '../../lib/toast-store';
import { Button, InlineAlert, Panel } from '../ui';
import { NumberField } from './NumberField';
import styles from './scanner.module.css';

const val = (text: string): number => (text.trim() === '' ? NaN : Number(text));

/** What the numbers assume: the fee each of your accounts really pays, and what the scanner refuses to trust. */
export function SettingsTab({ settings, onSaved }: { settings: ScannerSettings; onSaved: () => void }) {
  const [form, setForm] = useState<ScannerForm>(() => scannerToForm(settings));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const setText = (n: number) => (Number.isNaN(n) ? '' : String(n));

  async function save() {
    setServerErrors([]);
    const r = scannerFromForm(form);
    if (r.ok === false) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await saveArbitrageSettings({ scanner: r.update });
      pushToast({ kind: 'success', title: 'Scanner settings saved', detail: 'Every figure uses them from the next scan.' });
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_settings') setServerErrors(e.message.split(/(?<=\.) /));
      else pushToast({ kind: 'error', title: 'Could not save', detail: describeError(e).detail });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.stack}>
      <Panel title="Fees">
        <p className={styles.modeText}>
          The gap after fees is the price gap minus the taker fee on both sides. Standard accounts pay 10 basis points (0.10%) on a market order, MEXC 5. If you have a VIP level, a fee-token discount or a different tier, enter what you really pay: every
          figure, the live table, the auto-trader and the profit estimates, uses these.
        </p>
        <div className={styles.formGrid}>
          {ALL_EXCHANGES.map((ex) => (
            <NumberField
              key={ex}
              id={`fee-${ex}`}
              label={`${exchangeLabel(ex)} taker fee (bps)`}
              hint={`${(Number(form.feeBps[ex] || 0) / 100).toFixed(3)}% per trade. Standard: ${STANDARD_FEES[ex]}.`}
              value={val(form.feeBps[ex])}
              error={errors[`fee.${ex}`]}
              onChange={(n) => setForm((f) => ({ ...f, feeBps: { ...f.feeBps, [ex]: setText(n) } }))}
            />
          ))}
        </div>
        <div className={styles.formActions}>
          <Button variant="ghost" onClick={() => setForm((f) => ({ ...f, feeBps: Object.fromEntries(ALL_EXCHANGES.map((e) => [e, String(STANDARD_FEES[e])])) as ScannerForm['feeBps'] }))}>
            Use standard fees
          </Button>
        </div>
      </Panel>

      <Panel title="What the scanner refuses to trust">
        <div className={styles.formGrid}>
          <NumberField id="sc-vol" label="Smallest 24h volume (USDT)" hint="A pair with less volume on either exchange gets a warning: little can be traded." value={val(form.minVolumeUsd)} error={errors.minVolumeUsd} onChange={(n) => setForm((f) => ({ ...f, minVolumeUsd: setText(n) }))} />
          <NumberField id="sc-gross" label="Largest believable gap (bps)" hint="Above this a gap gets a warning: it is almost always the same ticker on two different assets, not an arbitrage." value={val(form.maxGrossBps)} error={errors.maxGrossBps} onChange={(n) => setForm((f) => ({ ...f, maxGrossBps: setText(n) }))} />
          <NumberField id="sc-spread" label="Widest bid-ask spread (bps)" hint="An exchange quoting wider than this for a pair gets a warning." value={val(form.maxSpreadBps)} error={errors.maxSpreadBps} onChange={(n) => setForm((f) => ({ ...f, maxSpreadBps: setText(n) }))} />
        </div>
      </Panel>

      {serverErrors.length > 0 && <InlineAlert severity="error" title="The server did not accept these numbers" detail={serverErrors.join(' ')} />}
      <div className={styles.formActions}>
        <Button variant="primary" loading={saving} onClick={() => void save()}>
          Save
        </Button>
        <Button variant="ghost" disabled={saving} onClick={() => { setForm(scannerToForm(settings)); setErrors({}); setServerErrors([]); }}>
          Undo changes
        </Button>
      </div>
    </div>
  );
}
