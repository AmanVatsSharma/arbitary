'use client';

import { useState, type FormEvent } from 'react';
import { notifyExchangeStatusChanged, useExchangeStatus, type ExchangeStatus } from '../../hooks/useExchangeStatus';
import { apiFetch } from '../../lib/api';
import { describeError, type UserFacingError } from '../../lib/error-messages';
import { fmtUtcDateTime } from '../../lib/format';
import { pushToast } from '../../lib/toast-store';
import { Badge, Button, Dialog, Field, InlineAlert, Input, Panel, Skeleton } from '../ui';
import { CircleCheck, CircleX, KeyRound, TriangleAlert, Unplug } from '../ui/icons';
import styles from './settings.module.css';

function PermissionList({ permissions }: { permissions: NonNullable<ExchangeStatus['permissions']> }) {
  return (
    <ul className={styles.checks} aria-label="Key permissions">
      <li className={`${styles.check} ${permissions.spotTrading ? styles.checkOk : styles.checkBad}`}>
        {permissions.spotTrading ? <CircleCheck size={16} aria-hidden /> : <CircleX size={16} aria-hidden />}
        <span>{permissions.spotTrading ? 'Spot trading enabled' : 'Spot trading is not enabled on this key'}</span>
      </li>
      <li className={`${styles.check} ${permissions.withdrawalsEnabled ? styles.checkBad : styles.checkOk}`}>
        {permissions.withdrawalsEnabled ? <CircleX size={16} aria-hidden /> : <CircleCheck size={16} aria-hidden />}
        <span>{permissions.withdrawalsEnabled ? 'Withdrawals are enabled. Replace this key.' : 'Withdrawals disabled'}</span>
      </li>
      <li className={`${styles.check} ${permissions.ipRestricted ? styles.checkOk : styles.checkWarn}`}>
        {permissions.ipRestricted ? <CircleCheck size={16} aria-hidden /> : <TriangleAlert size={16} aria-hidden />}
        <span>
          {permissions.ipRestricted
            ? 'Restricted to trusted IP addresses'
            : "Not IP-restricted. Restrict this key to this server's IP address in Binance."}
        </span>
      </li>
    </ul>
  );
}

export function ExchangeConnection() {
  const status = useExchangeStatus();
  const { data } = status;

  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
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
  const showForm = !!data && (!data.connected || replacing);
  const canSubmit = !blocked && apiKey.trim() !== '' && apiSecret.trim() !== '';

  async function connect(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setFormError(null);
    setConnectWarning(null);
    try {
      const result = await apiFetch<ExchangeStatus>('/api/settings/exchange', {
        method: 'PUT',
        json: { apiKey: apiKey.trim(), apiSecret: apiSecret.trim() },
      });
      setConnectWarning(result.warning ?? null);
      setReplacing(false);
      pushToast({ kind: 'success', title: 'Binance connected', detail: 'The key was verified and stored encrypted.' });
      notifyExchangeStatusChanged();
    } catch (err) {
      setFormError(describeError(err));
    } finally {
      // The secret never outlives the request: success or failure, both fields are emptied.
      setApiKey('');
      setApiSecret('');
      setSubmitting(false);
    }
  }

  async function disconnect() {
    setDisconnecting(true);
    setDisconnectError(null);
    try {
      await apiFetch('/api/settings/exchange', { method: 'DELETE' });
      setConfirmOpen(false);
      setConnectWarning(null);
      setReplacing(false);
      pushToast({ kind: 'success', title: 'Binance disconnected', detail: 'Orders are blocked until you reconnect.' });
      notifyExchangeStatusChanged();
    } catch (err) {
      setDisconnectError(describeError(err));
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <Panel title="Binance connection">
      {!data && status.loading && (
        <div aria-busy="true">
          <Skeleton width={180} height={20} />
        </div>
      )}

      {!data && !status.loading && status.error && (
        <InlineAlert
          severity="error"
          title={describeError(status.error).title}
          detail={describeError(status.error).detail}
        />
      )}

      {data && (
        <>
          <div className={styles.statusHead}>
            {data.connected ? <Badge tone="accent">Connected</Badge> : <Badge tone="warn">Not connected</Badge>}
            {data.connected && data.keyHint && (
              <span className={styles.keyHint}>
                <KeyRound size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 6 }} />
                {`…${data.keyHint}`}
              </span>
            )}
            {data.connected && data.verifiedAt && (
              <span className={styles.muted}>Verified {fmtUtcDateTime(data.verifiedAt)}</span>
            )}
          </div>

          {blocked && (
            <div className={styles.alertGap}>
              <InlineAlert severity="error" title="Key storage unavailable" detail={blocked} />
            </div>
          )}

          {(connectWarning ?? data.warning) && (
            <div className={styles.alertGap}>
              <InlineAlert severity="warning" title="Connected, with a warning" detail={connectWarning ?? data.warning} />
            </div>
          )}

          {data.connected && data.permissions && <PermissionList permissions={data.permissions} />}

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
                <InlineAlert
                  severity={formError.severity}
                  title={formError.title}
                  detail={formError.detail}
                  action={formError.action}
                />
              )}
              <Field label="API key" htmlFor="binance-api-key">
                <Input
                  id="binance-api-key"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  disabled={!!blocked || submitting}
                  data-1p-ignore
                  data-lpignore="true"
                />
              </Field>
              <Field
                label="API secret"
                htmlFor="binance-api-secret"
                hint="Encrypted before it is stored. It is never shown again."
              >
                <Input
                  id="binance-api-secret"
                  type="password"
                  value={apiSecret}
                  onChange={(e) => setApiSecret(e.target.value)}
                  autoComplete="new-password"
                  autoCapitalize="off"
                  spellCheck={false}
                  disabled={!!blocked || submitting}
                  data-1p-ignore
                  data-lpignore="true"
                />
              </Field>
              <div className={styles.actions}>
                <Button type="submit" variant="primary" loading={submitting} disabled={!canSubmit}>
                  Validate and connect
                </Button>
                {replacing && (
                  <Button
                    onClick={() => {
                      setReplacing(false);
                      setFormError(null);
                      setApiKey('');
                      setApiSecret('');
                    }}
                    disabled={submitting}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          )}

          <p className={styles.guidance}>
            Create a Binance API key with <strong>Enable Spot &amp; Margin Trading</strong> only. Leave{' '}
            <strong>Enable Withdrawals</strong> off: keys that can withdraw are rejected. Restrict the key to this
            server&apos;s IP address. Your secret is encrypted before it is stored and is never shown again.
          </p>
        </>
      )}

      <Dialog
        open={confirmOpen}
        title="Disconnect Binance?"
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
        <p>Orders will stop immediately. You can reconnect with the same or a different key.</p>
        {disconnectError && (
          <div style={{ marginTop: 12 }}>
            <InlineAlert severity="error" title={disconnectError.title} detail={disconnectError.detail} />
          </div>
        )}
      </Dialog>
    </Panel>
  );
}
