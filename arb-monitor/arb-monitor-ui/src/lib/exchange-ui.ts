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
  keyLabel: string;
  secretLabel: string;
  advice: string;
}

const GUIDANCE: Record<ExchangeType, Guidance> = {
  binance: {
    needsPassphrase: false,
    keyLabel: 'API key',
    secretLabel: 'API secret',
    advice:
      "Create a Binance API key with Enable Spot & Margin Trading. Any key is accepted, withdrawals included: nothing here withdraws, so leave Enable Withdrawals off unless you need it. Restricting the key to this server's IP address is recommended.",
  },
  okx: {
    needsPassphrase: true,
    keyLabel: 'API key',
    secretLabel: 'Secret key',
    advice:
      "Create an OKX API key with the Trade permission and a passphrase of your choice. Any key is accepted, Withdraw included: nothing here withdraws, so leave it off unless you need it. Restricting the key to this server's IP address is recommended.",
  },
  kucoin: {
    needsPassphrase: true,
    keyLabel: 'API key',
    secretLabel: 'API secret',
    advice:
      "Create a KuCoin API key with the Spot permission and a passphrase of your choice. Any key is accepted, Transfer included (it can move funds out): nothing here transfers, so leave it off unless you need it. Restricting the key to this server's IP address is recommended. Orders trade from your Spot HF account, so fund that account.",
  },
  bitget: {
    needsPassphrase: true,
    keyLabel: 'API key',
    secretLabel: 'Secret key',
    advice:
      "Create a Bitget API key on a classic spot account (the Unified Trading Account's keys use a different API that this app does not speak yet) with the Spot trading permission and a passphrase of your choice. Any key is accepted, withdrawal permission included: nothing here withdraws, so leave it off unless you need it. Bitget cannot show us what a key is allowed to do, so we cannot check it for you. Restricting the key to this server's IP address is recommended.",
  },
  mexc: {
    needsPassphrase: false,
    keyLabel: 'Access key',
    secretLabel: 'Secret key',
    advice:
      "Create a MEXC API key with spot trading enabled. Any key is accepted. MEXC cannot show us what a key is allowed to do, so we cannot check it for you: withdrawal permission is up to you, and restricting the key to this server's IP address is recommended.",
  },
};

export const guidanceFor = (exchange: ExchangeType): Guidance => GUIDANCE[exchange];

export interface ConnectionFields {
  apiKey: string;
  apiSecret: string;
  passphrase: string;
}

/** The request body: key and secret trimmed, the passphrase exactly as typed, only where the exchange uses one. */
export function connectBody(exchange: ExchangeType, f: ConnectionFields): Record<string, unknown> {
  const g = GUIDANCE[exchange];
  return {
    apiKey: f.apiKey.trim(),
    apiSecret: f.apiSecret.trim(),
    ...(g.needsPassphrase ? { passphrase: f.passphrase } : {}),
  };
}

export function canSubmitConnection(exchange: ExchangeType, f: ConnectionFields, blocked: string | null): boolean {
  const g = GUIDANCE[exchange];
  if (blocked) return false;
  if (f.apiKey.trim() === '' || f.apiSecret.trim() === '') return false;
  if (g.needsPassphrase && f.passphrase === '') return false;
  return true;
}
