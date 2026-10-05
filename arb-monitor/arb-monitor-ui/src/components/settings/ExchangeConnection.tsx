'use client';

import { useState, type FormEvent } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { notifyExchangeStatusChanged, useExchangeStatus, type ExchangeStatus } from '../../hooks/useExchangeStatus';
import { apiFetch } from '../../lib/api';
import { describeError, type UserFacingError } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { canSubmitConnection, connectBody, guidanceFor, type ConnectionFields } from '../../lib/exchange-ui';
import { fmtUtcDateTime } from '../../lib/format';
import { pushToast } from '../../lib/toast-store';
import { Badge, Button, Dialog, Field, InlineAlert, Input, Panel, Skeleton } from '../ui';
import { CircleCheck, CircleX, KeyRound, TriangleAlert, Unplug } from '../ui/icons';
import styles from './settings.module.css';

function PermissionList({ exchange, permissions }: { exchange: ExchangeType; permissions: NonNullable<ExchangeStatus['permissions']> }) {
  const label = exchangeLabel(exchange);
  return (
    <ul className={styles.checks} aria-label="Key permissions">
      <li className={`${styles.check} ${permissions.spotTrading ? styles.checkOk : styles.checkBad}`}>
        {permissions.spotTrading ? <CircleCheck size={16} aria-hidden /> : <CircleX size={16} aria-hidden />}
        <span>{permissions.spotTrading ? 'Spot trading enabled' : 'Spot trading is not enabled on this key'}</span>
      </li>
      {permissions.withdrawalsEnabled ? (
        <li className={`${styles.check} ${styles.checkBad}`}>
          <CircleX size={16} aria-hidden />
          <span>Withdrawals are enabled. Replace this key.</span>
        </li>
      ) : permissions.withdrawalsUnknown ? (
        <li className={`${styles.check} ${styles.checkWarn}`}>
          <TriangleAlert size={16} aria-hidden />
          <span>{label} cannot show what this key can do. You confirmed it is trade-only.</span>
        </li>
      ) : (
        <li className={`${styles.check} ${styles.checkOk}`}>
          <CircleCheck size={16} aria-hidden />
          <span>Withdrawals disabled</span>
        </li>
      )}
      <li className={`${styles.check} ${permissions.ipRestricted ? styles.checkOk : styles.checkWarn}`}>
        {permissions.ipRestricted ? <CircleCheck size={16} aria-hidden /> : <TriangleAlert size={16} aria-hidden />}
        <span>
          {permissions.ipRestricted
            ? 'Restricted to trusted IP addresses'
            : `Not IP-restricted. Restrict this key to this server's IP address in ${label}.`}
        </span>
      </li>
    </ul>
  );
}

const EMPTY: ConnectionFields = { apiKey: '', apiSecret: '', passphrase: '', tradeOnlyConfirmed: false };

/** One exchange's connection: status, the key's permissions, and the form to connect, replace or remove it. */
export function ExchangeConnection({ exchange }: { exchange: ExchangeType }) {
  const label = exchangeLabel(exchange);
  const guide = guidanceFor(exchange);
  const status = useExchangeStatus(exchange);
  const { data } = status;
  const base = `/api/settings/exchanges/${exchange}`;

  const [fields, setFields] = useState<ConnectionFields>(EMPTY);
  const set = (patch: Partial<ConnectionFields>) => setFields((f) => ({ ...f, ...patch }));
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<UserFacingError | null>(null);
  const [connectWarning, setConnectWarning] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState<UserFacingError | null>(null);

  const blocked = data
    ? !data.ready.masterKey
      ? 'The server has no encryption key configured, so keys cannot be stored. Contact your administrator.'
      : !data.ready.database
        ? 'The database is unavailable, so keys cannot be stored.'
        : null
    : null;
  const showForm = !!data && data.available && (!data.connected || replacing);
  const canSubmit = canSubmitConnection(exchange, fields, blocked);

  async function connect(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setFormError(null);
    setConnectWarning(null);
    try {
      const result = await apiFetch<ExchangeStatus>(base, { method: 'PUT', json: connectBody(exchange, fields) });
      setConnectWarning(result.warning ?? null);
      setReplacing(false);
      pushToast({ kind: 'success', title: `${label} connected`, detail: 'The key was verified and stored encrypted.' });
      notifyExchangeStatusChanged();
    } catch (err) {
      setFormError(describeError(err));
    } finally {
      // The secret and passphrase never outlive the request: success or failure, every field is emptied.
      setFields(EMPTY);
      setSubmitting(false);
    }
  }

  async function disconnect() {
    setDisconnecting(true);
    setDisconnectError(null);
    try {
      await apiFetch(base, { method: 'DELETE' });
      setConfirmOpen(false);
      setConnectWarning(null);
      setReplacing(false);
      pushToast({ kind: 'success', title: `${label} disconnected`, detail: 'Orders are blocked until you reconnect.' });
      notifyExchangeStatusChanged();
    } catch (err) {
      setDisconnectError(describeError(err));
    } finally {
      setDisconnecting(false);
    }
  }

  const id = (name: string) => `${exchange}-${name}`;

  return (
    <Panel title={`${label} connection`}>
      {!data && status.loading && (
        <div aria-busy="true">
          <Skeleton width={180} height={20} />
        </div>
      )}

      {!data && !status.loading && status.error && (
        <InlineAlert severity="error" title={describeError(status.error).title} detail={describeError(status.error).detail} />
      )}

      {data && (
        <>
          <div className={styles.statusHead}>
            {data.connected ? <Badge tone="accent">Connected</Badge> : <Badge tone="warn">Not connected</Badge>}
            {data.available && (data.ordersEnabled ? <Badge tone="neutral">Orders on</Badge> : <Badge tone="neutral">Orders off on this server</Badge>)}
            {data.connected && data.keyHint && (
              <span className={styles.keyHint}>
                <KeyRound size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 6 }} />
                {`…${data.keyHint}`}
              </span>
            )}
            {data.connected && data.verifiedAt && <span className={styles.muted}>Verified {fmtUtcDateTime(data.verifiedAt)}</span>}
          </div>

          {!data.available && (
            <div className={styles.alertGap}>
              <InlineAlert severity="info" title="Not available yet" detail={`Connecting ${label} is not available in this version.`} />
            </div>
          )}

          {blocked && (
            <div className={styles.alertGap}>
              <InlineAlert severity="error" title="Key storage unavailable" detail={blocked} />
            </div>
          )}

          {data.connected && !data.ordersEnabled && (
            <div className={styles.alertGap}>
              <InlineAlert
                severity="info"
                title={`Orders on ${label} are switched off`}
                detail={`Balances can be read, but no order can be placed on ${label} until the server owner switches it on.`}
              />
            </div>
          )}

          {(connectWarning ?? data.warning) && (
            <div className={styles.alertGap}>
              <InlineAlert severity="warning" title="Connected, with a warning" detail={connectWarning ?? data.warning} />
            </div>
          )}

          {data.connected && data.permissions && <PermissionList exchange={exchange} permissions={data.permissions} />}

          {data.connected && !replacing && (
            <div className={styles.actions}>
              <Button icon={KeyRound} onClick={() => setReplacing(true)} disabled={!!blocked}>
                Replace key
              </Button>
              <Button variant="danger" icon={Unplug} onClick={() => setConfirmOpen(true)}>
                Disconnect
              </Button>
            </div>
          )}

          {showForm && (
            <form className={styles.form} onSubmit={connect} autoComplete="off" noValidate>
              {formError && (
                <InlineAlert severity={formError.severity} title={formError.title} detail={formError.detail} action={formError.action} />
              )}
              <Field label={guide.keyLabel} htmlFor={id('api-key')}>
                <Input
                  id={id('api-key')}
                  value={fields.apiKey}
                  onChange={(e) => set({ apiKey: e.target.value })}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  disabled={!!blocked || submitting}
                  data-1p-ignore
                  data-lpignore="true"
                />
              </Field>
              <Field label={guide.secretLabel} htmlFor={id('api-secret')} hint="Encrypted before it is stored. It is never shown again.">
                <Input
                  id={id('api-secret')}
                  type="password"
                  value={fields.apiSecret}
                  onChange={(e) => set({ apiSecret: e.target.value })}
                  autoComplete="new-password"
                  autoCapitalize="off"
                  spellCheck={false}
                  disabled={!!blocked || submitting}
                  data-1p-ignore
                  data-lpignore="true"
                />
              </Field>
              {guide.needsPassphrase && (
                <Field label="API passphrase" htmlFor={id('passphrase')} hint="The passphrase you chose when you created the key. Encrypted like the secret.">
                  <Input
                    id={id('passphrase')}
                    type="password"
                    value={fields.passphrase}
                    onChange={(e) => set({ passphrase: e.target.value })}
                    autoComplete="new-password"
                    autoCapitalize="off"
                    spellCheck={false}
                    disabled={!!blocked || submitting}
                    data-1p-ignore
                    data-lpignore="true"
                  />
                </Field>
              )}
              {guide.tradeOnlyTick && (
                <label className={styles.tick}>
                  <input
                    type="checkbox"
                    checked={fields.tradeOnlyConfirmed}
                    onChange={(e) => set({ tradeOnlyConfirmed: e.target.checked })}
                    disabled={!!blocked || submitting}
                  />
                  <span>
                    I created this key for trading only, with no withdrawal permission, and restricted it to this server&apos;s IP address.
                  </span>
                </label>
              )}
              <div className={styles.actions}>
                <Button type="submit" variant="primary" loading={submitting} disabled={!canSubmit}>
                  Validate and connect
                </Button>
                {replacing && (
                  <Button
                    onClick={() => {
                      setReplacing(false);
                      setFormError(null);
                      setFields(EMPTY);
                    }}
                    disabled={submitting}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          )}

          {data.available && (
            <p className={styles.guidance}>
              {guide.advice} Your secret is encrypted before it is stored and is never shown again.
            </p>
          )}
        </>
      )}

      <Dialog
        open={confirmOpen}
        title={`Disconnect ${label}?`}
        onClose={() => setConfirmOpen(false)}
        dismissible={!disconnecting}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={disconnecting}>
              Cancel
            </Button>
            <Button variant="danger" icon={Unplug} loading={disconnecting} onClick={disconnect}>
              Disconnect
            </Button>
          </>
        }
      >
        <p>{`Orders on ${label} will stop immediately. You can reconnect with the same or a different key.`}</p>
        {disconnectError && (
          <div style={{ marginTop: 12 }}>
            <InlineAlert severity="error" title={disconnectError.title} detail={disconnectError.detail} />
          </div>
        )}
      </Dialog>
    </Panel>
  );
}
