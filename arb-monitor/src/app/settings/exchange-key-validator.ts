import { BINANCE_BASE_URL } from '../execution/binance-constants';
import { buildSignedQuery } from '../execution/binance-signing';

export type KeyErrorCode = 'binance_rejected' | 'cannot_trade' | 'withdrawals_enabled' | 'binance_unreachable';

export class KeyValidationError extends Error {
  constructor(
    readonly code: KeyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'KeyValidationError';
  }
}

export type { KeyPermissions } from '../execution/venues/venue';
import type { KeyPermissions } from '../execution/venues/venue';

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** Verifies a key against Binance before it is stored. Never includes the key/secret in errors. */
export class ExchangeKeyValidator {
  constructor(
    private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
    private readonly now: () => number = Date.now,
  ) {}

  async validate(apiKey: string, apiSecret: string): Promise<KeyPermissions> {
    const account = (await this.signedGet('/api/v3/account', apiKey, apiSecret)) as { canTrade?: boolean };
    const restrictions = (await this.signedGet('/sapi/v1/account/apiRestrictions', apiKey, apiSecret)) as {
      enableWithdrawals?: boolean;
      ipRestrict?: boolean;
      enableSpotAndMarginTrading?: boolean;
    };

    const permissions: KeyPermissions = {
      spotTrading: account.canTrade === true && restrictions.enableSpotAndMarginTrading !== false,
      withdrawalsEnabled: restrictions.enableWithdrawals === true,
      ipRestricted: restrictions.ipRestrict === true,
    };

    if (permissions.withdrawalsEnabled) {
      throw new KeyValidationError(
        'withdrawals_enabled',
        'This API key can withdraw funds. Disable withdrawals on the key in Binance, then connect it again.',
      );
    }
    if (!permissions.spotTrading) {
      throw new KeyValidationError(
        'cannot_trade',
        'This API key cannot trade spot. Enable "Spot & Margin Trading" on the key in Binance.',
      );
    }
    return permissions;
  }

  private async signedGet(path: string, apiKey: string, apiSecret: string): Promise<unknown> {
    const query = buildSignedQuery(apiSecret, {}, this.now());
    let res: Awaited<ReturnType<FetchFn>>;
    try {
      res = await this.fetchFn(`${BINANCE_BASE_URL}${path}?${query}`, {
        method: 'GET',
        headers: { 'X-MBX-APIKEY': apiKey, Accept: 'application/json' },
      });
    } catch {
      throw new KeyValidationError('binance_unreachable', 'Could not reach Binance to verify the key. Try again shortly.');
    }
    const text = await res.text().catch(() => '');
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw new KeyValidationError('binance_unreachable', 'Binance returned an unreadable response. Try again shortly.');
      }
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      let msg = 'the key was not accepted';
      try {
        const parsed = JSON.parse(text) as { msg?: unknown };
        if (typeof parsed.msg === 'string') msg = parsed.msg.slice(0, 200);
      } catch {
        /* keep the generic message */
      }
      throw new KeyValidationError('binance_rejected', `Binance rejected the key: ${msg}`);
    }
    throw new KeyValidationError('binance_unreachable', `Binance is not responding normally (HTTP ${res.status}). Try again shortly.`);
  }
}
