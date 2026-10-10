import type { ExchangeType } from '@arb-monitor/shared-types';
import type { ExchangeStatus } from '../hooks/useExchangeStatus';
import { EXCHANGE_ORDER, exchangeLabel } from './exchange-meta';

/** An exchange can take an order only when its keys are connected AND the server has orders switched on for it. */
export const tradable = (s: ExchangeStatus): boolean => s.connected && s.ordersEnabled;

export function notTradableReason(s: ExchangeStatus | undefined): string | null {
  if (!s) return 'Status not loaded yet';
  if (!s.available) return 'Not available in this version';
  if (!s.connected) return 'Not connected';
  if (!s.ordersEnabled) return 'Orders are switched off on this server';
  return null;
}

const isExchange = (v: string | null): v is ExchangeType => v !== null && (EXCHANGE_ORDER as string[]).includes(v);

/**
 * The exchange the terminal shows. Any exchange can be looked at (charts, order book and prices are public, no key
 * needed), so a valid request is always kept; only the ticket cares whether it can trade. With no request, start on the
 * first exchange that can trade, else Binance.
 */
export function pickExchange(statuses: ExchangeStatus[] | null, requested: string | null): ExchangeType {
  if (isExchange(requested)) return requested;
  const list = statuses ?? [];
  const first = EXCHANGE_ORDER.find((e) => list.some((s) => s.exchange === e && tradable(s)));
  return (first as ExchangeType | undefined) ?? 'binance';
}

export interface PickerOption {
  value: ExchangeType;
  label: string;
  disabled: boolean;
  reason: string | null;
}

/** All four exchanges in a fixed order, each disabled with a reason unless it can take an order. */
export function pickerOptions(statuses: ExchangeStatus[] | null): PickerOption[] {
  return (EXCHANGE_ORDER as ExchangeType[]).map((value) => {
    const s = statuses?.find((x) => x.exchange === value);
    const reason = notTradableReason(s);
    return { value, label: exchangeLabel(value), disabled: reason !== null, reason };
  });
}

export interface Guidance {
  needsPassphrase: boolean;
  /** Show the "this key is trade-only and IP-restricted" confirmation (exchanges we cannot inspect). */
  tradeOnlyTick: boolean;
  keyLabel: string;
  secretLabel: string;
  advice: string;
}

const GUIDANCE: Record<ExchangeType, Guidance> = {
  binance: {
    needsPassphrase: false,
    tradeOnlyTick: false,
    keyLabel: 'API key',
    secretLabel: 'API secret',
    advice:
      "Create a Binance API key with Enable Spot & Margin Trading only. Leave Enable Withdrawals off: keys that can withdraw are rejected. Restrict the key to this server's IP address.",
  },
  okx: {
    needsPassphrase: true,
    tradeOnlyTick: false,
    keyLabel: 'API key',
    secretLabel: 'Secret key',
    advice:
      "Create an OKX API key with the Trade permission only and a passphrase of your choice. Leave Withdraw off: keys that can withdraw are rejected. Restrict the key to this server's IP address.",
  },
  kucoin: {
    needsPassphrase: true,
    tradeOnlyTick: false,
    keyLabel: 'API key',
    secretLabel: 'API secret',
    advice:
      "Create a KuCoin API key with the Spot permission only and a passphrase of your choice. Leave Transfer off, because it can move funds out: such keys are rejected. Restrict the key to this server's IP address. Orders trade from your Spot HF account, so fund that account.",
  },
  mexc: {
    needsPassphrase: false,
    tradeOnlyTick: true,
    keyLabel: 'Access key',
    secretLabel: 'Secret key',
    advice:
      "Create a MEXC API key with spot trading only and no withdrawal permission, and restrict it to this server's IP address. MEXC does not let us check what a key can do, so you confirm it below.",
  },
};

export const guidanceFor = (exchange: ExchangeType): Guidance => GUIDANCE[exchange];

export interface ConnectionFields {
  apiKey: string;
  apiSecret: string;
  passphrase: string;
  tradeOnlyConfirmed: boolean;
}

/** The request body: key and secret trimmed, the passphrase exactly as typed, the confirmation only where it applies. */
export function connectBody(exchange: ExchangeType, f: ConnectionFields): Record<string, unknown> {
  const g = GUIDANCE[exchange];
  return {
    apiKey: f.apiKey.trim(),
    apiSecret: f.apiSecret.trim(),
    ...(g.needsPassphrase ? { passphrase: f.passphrase } : {}),
    ...(g.tradeOnlyTick && f.tradeOnlyConfirmed ? { tradeOnlyConfirmed: true } : {}),
  };
}

export function canSubmitConnection(exchange: ExchangeType, f: ConnectionFields, blocked: string | null): boolean {
  const g = GUIDANCE[exchange];
  if (blocked) return false;
  if (f.apiKey.trim() === '' || f.apiSecret.trim() === '') return false;
  if (g.needsPassphrase && f.passphrase === '') return false;
  if (g.tradeOnlyTick && !f.tradeOnlyConfirmed) return false;
  return true;
}
