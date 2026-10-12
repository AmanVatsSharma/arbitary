import type { ExchangeType } from '@arb-monitor/shared-types';
import type { ExchangeStatus } from '../hooks/useExchangeStatus';
import { EXCHANGE_ORDER, exchangeLabel } from './exchange-meta';

/**
 * Where each exchange stands on the way to a first order: a key connected in Settings AND orders switched on by the
 * server owner. Pure, so the wording is specced; the Settings card only renders it.
 */
export type ReadinessState = 'unknown' | 'unavailable' | 'needs_both' | 'needs_key' | 'orders_off' | 'key_cannot_trade' | 'ready';

export interface ReadinessRow {
  exchange: ExchangeType;
  label: string;
  keyConnected: boolean;
  ordersOn: boolean;
  state: ReadinessState;
  headline: string;
  /** The one thing to do next (empty when ready). */
  next: string;
  /** Something worth fixing that does not stop trading. */
  warning: string | null;
}

export function readinessRows(statuses: ExchangeStatus[] | null): ReadinessRow[] {
  return (EXCHANGE_ORDER as ExchangeType[]).map((exchange) => {
    const label = exchangeLabel(exchange);
    const s = statuses?.find((x) => x.exchange === exchange);
    const base = { exchange, label, keyConnected: s?.connected ?? false, ordersOn: s?.ordersEnabled ?? false, warning: null as string | null };
    if (!s) return { ...base, state: 'unknown' as const, headline: 'Checking', next: '' };
    if (!s.available) return { ...base, state: 'unavailable' as const, headline: 'Not available in this version', next: '' };
    if (s.connected && s.permissions && !s.permissions.spotTrading) {
      return { ...base, state: 'key_cannot_trade' as const, headline: 'The key cannot place orders', next: `Enable spot trading on the ${label} key, or connect a different key.` };
    }
    if (!s.connected && !s.ordersEnabled) {
      return { ...base, state: 'needs_both' as const, headline: 'Not connected, orders switched off', next: `Connect a ${label} API key below, then ask the server owner to switch orders on for ${label}.` };
    }
    if (!s.connected) {
      return { ...base, state: 'needs_key' as const, headline: 'Orders are on, no key yet', next: `Connect an API key for ${label} below.` };
    }
    if (!s.ordersEnabled) {
      return {
        ...base,
        state: 'orders_off' as const,
        headline: 'Key connected, orders switched off',
        next: `The server owner switches orders on for ${label} (ENABLED_VENUES on the server). Until then ${label} is read-only: charts, prices and balances work.`,
      };
    }
    // What the key may do is the owner's choice: it is a warning, never a block.
    const warnings: string[] = [];
    if (s.permissions?.withdrawalsEnabled) warnings.push(`The ${label} key can withdraw funds. Nothing here needs that permission: remove it on the key if you do not need it.`);
    else if (s.permissions?.withdrawalsUnknown) warnings.push(`${label} does not show whether the key can withdraw funds.`);
    if (s.permissions && !s.permissions.ipRestricted) warnings.push(`The ${label} key is not restricted to this server's IP address. Restrict it to the address above.`);
    return { ...base, state: 'ready' as const, headline: 'Ready to trade', next: '', warning: warnings.length ? warnings.join(' ') : null };
  });
}

export function readinessSummary(rows: ReadinessRow[]): { ready: number; total: number; text: string } {
  const ready = rows.filter((r) => r.state === 'ready').length;
  return { ready, total: rows.length, text: `${ready} of ${rows.length} exchanges can take an order` };
}
