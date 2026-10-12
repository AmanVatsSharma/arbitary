'use client';

import { useExchangeStatuses } from '../../hooks/useExchangeStatus';
import { useServerIp } from '../../hooks/useServerIp';
import { exchangeColor } from '../../lib/exchange-meta';
import { readinessRows, readinessSummary, type ReadinessState } from '../../lib/readiness';
import { pushToast } from '../../lib/toast-store';
import { Badge, Button, InlineAlert, Panel, Skeleton, type Tone } from '../ui';
import { Copy, TriangleAlert } from '../ui/icons';
import styles from './settings.module.css';

const TONE: Record<ReadinessState, Tone> = {
  unknown: 'neutral',
  unavailable: 'neutral',
  needs_both: 'neutral',
  needs_key: 'warn',
  orders_off: 'warn',
  key_cannot_trade: 'sell',
  ready: 'buy',
};

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    pushToast({ kind: 'success', title: 'Address copied' });
  } catch {
    pushToast({ kind: 'error', title: 'Could not copy', detail: 'Select the address and copy it by hand.' });
  }
}

/**
 * The way to a first order, in one place: the address to put on every exchange key's IP whitelist (what the exchanges
 * actually see, read from the server), and for each exchange whether a key is connected and orders are switched on.
 */
export function TradingReadiness() {
  const statuses = useExchangeStatuses();
  const ip = useServerIp();
  const rows = readinessRows(statuses.data ?? null);
  const summary = readinessSummary(rows);
  const address = ip.data?.ipv4 ?? null;

  return (
    <div className={styles.readiness}>
      <Panel title="Ready to trade?" actions={statuses.data ? <Badge tone={summary.ready > 0 ? 'buy' : 'neutral'}>{summary.text}</Badge> : undefined}>
        <div className={styles.ipBlock}>
          <div>
            <div className={styles.ipLabel}>Allow this address on every exchange API key</div>
            {address ? (
              <code className={styles.ipValue} aria-label={`Server IPv4 address ${address}`}>
                {address}
              </code>
            ) : ip.loading && !ip.data ? (
              <Skeleton height={22} width={160} />
            ) : (
              <InlineAlert
                severity="warning"
                title="The server's address could not be read"
                detail={ip.data?.error ?? 'Try again in a minute. It is the public IPv4 address of the server this site runs on.'}
              />
            )}
            <p className={styles.muted}>
              Use the IPv4 address only. In each exchange, open the API key and add it under IP restriction (whitelist). Orders are sent from this address
              alone; a key restricted to it cannot be used from anywhere else.
            </p>
          </div>
          {address && (
            <Button variant="secondary" size="sm" icon={Copy} onClick={() => void copy(address)}>
              Copy
            </Button>
          )}
        </div>

        <ul className={styles.readyRows} aria-label="Readiness of each exchange">
          {rows.map((r) => (
            <li key={r.exchange} className={styles.readyRow}>
              <div className={styles.readyName}>
                <span className={styles.readyDot} style={{ background: exchangeColor(r.exchange) }} aria-hidden />
                {r.label}
              </div>
              <div className={styles.readyBody}>
                <Badge tone={TONE[r.state]}>{r.headline}</Badge>
                {r.next && <p className={styles.readyNext}>{r.next}</p>}
                {r.warning && (
                  <p className={styles.readyWarn}>
                    <TriangleAlert size={14} aria-hidden /> {r.warning}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
