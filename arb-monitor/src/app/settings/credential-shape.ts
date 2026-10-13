import type { ExchangeType } from '@arb-monitor/shared-types';

export interface CredentialShape {
  label: string;
  needsPassphrase: boolean;
  keyRe: RegExp;
  secretRe: RegExp;
  /** Shown when the key or secret does not look right. */
  message: string;
}

/**
 * What each exchange's credentials look like, so obvious paste mistakes are caught before any network call.
 * Binance's wording is unchanged. The others are deliberately loose about length: only characters and rough size.
 */
export const CREDENTIAL_SHAPE: Record<ExchangeType, CredentialShape> = {
  binance: {
    label: 'Binance',
    needsPassphrase: false,
    keyRe: /^[A-Za-z0-9]{32,128}$/,
    secretRe: /^[A-Za-z0-9]{32,128}$/,
    message: 'The API key and secret must each be 32–128 letters and digits, exactly as Binance shows them.',
  },
  mexc: {
    label: 'MEXC',
    needsPassphrase: false,
    keyRe: /^[A-Za-z0-9]{8,64}$/,
    secretRe: /^[A-Za-z0-9]{16,128}$/,
    message: 'The MEXC access key and secret key must be letters and digits only, exactly as MEXC shows them.',
  },
  kucoin: {
    label: 'KuCoin',
    needsPassphrase: true,
    keyRe: /^[A-Za-z0-9]{16,64}$/,
    secretRe: /^[A-Za-z0-9-]{16,64}$/,
    message: 'The KuCoin API key and secret must be letters, digits and dashes only, exactly as KuCoin shows them.',
  },
  okx: {
    label: 'OKX',
    needsPassphrase: true,
    keyRe: /^[A-Za-z0-9-]{16,64}$/,
    secretRe: /^[A-Za-z0-9]{16,128}$/,
    message: 'The OKX API key and secret must be letters, digits and dashes only, exactly as OKX shows them.',
  },
  bitget: {
    label: 'Bitget',
    needsPassphrase: true,
    // Bitget keys look like "bg_" followed by hex; the secret is a long hex string. Deliberately loose, like the others.
    keyRe: /^[A-Za-z0-9_-]{16,80}$/,
    secretRe: /^[A-Za-z0-9]{16,128}$/,
    message: 'The Bitget API key (bg_ and letters or digits) and secret must be pasted exactly as Bitget shows them.',
  },
};

export type ShapeResult =
  | { ok: true; apiKey: string; apiSecret: string; passphrase: string | undefined }
  | { ok: false; message: string };

/**
 * Checks untrusted key, secret and passphrase input for an exchange. The key and secret are trimmed (pasted
 * whitespace); the passphrase is kept exactly as given because exchanges use it literally. Never includes
 * the submitted values in a message.
 */
export function checkShape(
  exchange: ExchangeType,
  input: { apiKey?: unknown; apiSecret?: unknown; passphrase?: unknown },
): ShapeResult {
  const shape = CREDENTIAL_SHAPE[exchange];
  if (typeof input.apiKey !== 'string' || typeof input.apiSecret !== 'string') {
    return { ok: false, message: 'apiKey and apiSecret are required.' };
  }
  const apiKey = input.apiKey.trim();
  const apiSecret = input.apiSecret.trim();
  if (!shape.keyRe.test(apiKey) || !shape.secretRe.test(apiSecret)) return { ok: false, message: shape.message };

  if (!shape.needsPassphrase) return { ok: true, apiKey, apiSecret, passphrase: undefined };
  const p = input.passphrase;
  if (typeof p !== 'string' || p.length === 0) {
    return { ok: false, message: `${shape.label} also needs the API passphrase you chose when you created the key.` };
  }
  if (p.length > 128 || /[\u0000-\u001f\u007f]/.test(p)) {
    return { ok: false, message: `The ${shape.label} passphrase must be 1 to 128 characters with no control characters.` };
  }
  return { ok: true, apiKey, apiSecret, passphrase: p };
}
