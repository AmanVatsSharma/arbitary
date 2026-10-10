'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useLimits, type OrderLimits as Limits } from '../../hooks/useLimits';
import { useUsage } from '../../hooks/useUsage';
import { apiFetch } from '../../lib/api';
import { describeError, type UserFacingError } from '../../lib/error-messages';
import { fmtMoney, fmtUtcDateTime } from '../../lib/format';
import { normaliseSymbolsInput, parseLimitsForm, type LimitsFormInput } from '../../lib/limits-form';
import { pushToast } from '../../lib/toast-store';
import { Button, Field, InlineAlert, Input, Panel, Skeleton } from '../ui';
import styles from './settings.module.css';

const toForm = (l: Limits): LimitsFormInput => ({
  symbols: l.symbols.join(', '),
  maxOrderUsd: String(l.maxOrderUsd),
  maxDailyUsd: String(l.maxDailyUsd),
  allowAnySymbol: l.allowAnySymbol,
  maxSpreadBps: String(l.maxSpreadBps),
  minVolume24hUsd: String(l.minVolume24hUsd),
});

const sameLimits = (a: Limits, b: Limits) =>
  a.maxOrderUsd === b.maxOrderUsd &&
  a.maxDailyUsd === b.maxDailyUsd &&
  a.allowAnySymbol === b.allowAnySymbol &&
  a.maxSpreadBps === b.maxSpreadBps &&
  a.minVolume24hUsd === b.minVolume24hUsd &&
  a.symbols.length === b.symbols.length &&
  a.symbols.every((s, i) => s === b.symbols[i]);

function DailyUsage({ spent, limit, since }: { spent: number; limit: number; since: string }) {
  const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
  return (
    <div className={styles.usage}>
      <div className={styles.usageRow}>
        <span>Used today</span>
        <span className={styles.usageFigures}>
          {fmtMoney(spent)} of {fmtMoney(limit)}
        </span>
      </div>
      <div
        className={styles.meter}
        role="progressbar"
        aria-label="Daily limit used"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(spent, limit)}
      >
        <div className={`${styles.meterFill}${pct >= 100 ? ` ${styles.meterFillFull}` : ''}`} style={{ width: `${pct}%` }} />
      </div>
      <div className={styles.muted} style={{ marginTop: 6 }}>
        Counting since {since}
      </div>
    </div>
  );
}

export function OrderLimits() {
  const limits = useLimits();
  const usage = useUsage();

  const [form, setForm] = useState<LimitsFormInput | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<UserFacingError | null>(null);

  // Fill the form once when the saved limits first arrive; later refreshes must not clobber edits.
  const saved = limits.data;
  useEffect(() => {
    if (saved && form === null) setForm(toForm(saved));
  }, [saved, form]);

  const parsed = form ? parseLimitsForm(form) : null;
  const errors = showErrors && parsed && !parsed.ok ? parsed.errors : {};
  const dirty = !!form && !!saved && (!parsed || !parsed.ok || !sameLimits(parsed.value, saved));

  const edit = (patch: Partial<LimitsFormInput>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setServerError(null);
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (!parsed || !parsed.ok) return;
    setSaving(true);
    setServerError(null);
    try {
      const next = await apiFetch<Limits>('/api/settings/limits', { method: 'PUT', json: parsed.value });
      setForm(toForm(next));
      setShowErrors(false);
      pushToast({ kind: 'success', title: 'Limits saved' });
      void limits.refresh();
      void usage.refresh();
    } catch (err) {
      setServerError(describeError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="Order limits">
      {!saved && limits.loading && <Skeleton width="60%" height={20} />}

      {!saved && !limits.loading && limits.error && (
        <InlineAlert
          severity="error"
          title={describeError(limits.error).title}
          detail={describeError(limits.error).detail}
        />
      )}

      {saved && form && (
        <>
          {usage.data ? (
            <DailyUsage spent={usage.data.spentTodayUsd} limit={saved.maxDailyUsd} since={fmtUtcDateTime(usage.data.windowStart)} />
          ) : (
            usage.error && <p className={`${styles.muted} ${styles.usage}`}>Today&apos;s usage is unavailable right now.</p>
          )}

          <form onSubmit={save} noValidate>
            {serverError && (
              <div className={styles.alertGap}>
                <InlineAlert severity={serverError.severity} title={serverError.title} detail={serverError.detail} />
              </div>
            )}
            <div className={styles.limitsGrid}>
              <div className={styles.wide}>
                <label className={styles.tick}>
                  <input
                    type="checkbox"
                    checked={form.allowAnySymbol}
                    onChange={(e) => edit({ allowAnySymbol: e.target.checked })}
                  />
                  <span>
                    Allow any USDT pair the exchange lists. When this is off, only the symbols below can be traded.
                  </span>
                </label>
              </div>
              <div className={styles.wide}>
                <Field
                  label={form.allowAnySymbol ? 'Always-allowed symbols (optional)' : 'Allowed symbols'}
                  htmlFor="limit-symbols"
                  hint="USDT pairs only, comma-separated, e.g. BTCUSDT, ETHUSDT"
                  error={errors.symbols}
                >
                  <Input
                    id="limit-symbols"
                    value={form.symbols}
                    onChange={(e) => edit({ symbols: e.target.value })}
                    onBlur={() => edit({ symbols: normaliseSymbolsInput(form.symbols) })}
                    invalid={!!errors.symbols}
                    spellCheck={false}
                    autoCapitalize="characters"
                  />
                </Field>
              </div>
              <Field label="Max per order (USD)" htmlFor="limit-order" error={errors.maxOrderUsd}>
                <Input
                  id="limit-order"
                  numeric
                  inputMode="decimal"
                  value={form.maxOrderUsd}
                  onChange={(e) => edit({ maxOrderUsd: e.target.value })}
                  invalid={!!errors.maxOrderUsd}
                />
              </Field>
              <Field label="Max per day (USD)" htmlFor="limit-daily" error={errors.maxDailyUsd}>
                <Input
                  id="limit-daily"
                  numeric
                  inputMode="decimal"
                  value={form.maxDailyUsd}
                  onChange={(e) => edit({ maxDailyUsd: e.target.value })}
                  invalid={!!errors.maxDailyUsd}
                />
              </Field>
              <Field
                label="Widest spread for a market order (bps)"
                htmlFor="limit-spread"
                hint="1 bp is 0.01%. A market order is refused when the gap between buy and sell price is wider than this. Limit orders are not affected."
                error={errors.maxSpreadBps}
              >
                <Input
                  id="limit-spread"
                  numeric
                  inputMode="decimal"
                  value={form.maxSpreadBps}
                  onChange={(e) => edit({ maxSpreadBps: e.target.value })}
                  invalid={!!errors.maxSpreadBps}
                />
              </Field>
              <Field
                label="Smallest 24h volume for a market order (USD)"
                htmlFor="limit-volume"
                hint="A market order is refused on a pair that traded less than this in the last 24 hours. 0 switches this check off."
                error={errors.minVolume24hUsd}
              >
                <Input
                  id="limit-volume"
                  numeric
                  inputMode="decimal"
                  value={form.minVolume24hUsd}
                  onChange={(e) => edit({ minVolume24hUsd: e.target.value })}
                  invalid={!!errors.minVolume24hUsd}
                />
              </Field>
            </div>
            <div className={styles.actions} style={{ marginTop: 16 }}>
              <Button type="submit" variant="primary" loading={saving} disabled={!dirty}>
                Save limits
              </Button>
            </div>
          </form>

          <p className={styles.note}>
            These limits protect against mistakes. This dashboard has no login, so they do not stop a malicious visitor.
          </p>
        </>
      )}
    </Panel>
  );
}
