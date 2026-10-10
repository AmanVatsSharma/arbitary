import { Inject, Injectable, Optional } from '@nestjs/common';
import { getPublicJson } from '../common/public-json';

export const SERVER_IP_OPTIONS = 'SERVER_IP_OPTIONS';

export interface ServerIpOptions {
  fetchFn: typeof fetch;
  now: () => number;
  /** An address the owner set (`SERVER_PUBLIC_IP`); used as is, no lookup. */
  configured: string | undefined;
}

export interface ServerIp {
  /** The IPv4 address the exchanges see when this server calls them: the one to put on an API key's IP whitelist. */
  ipv4: string | null;
  source: 'configured' | 'lookup' | null;
  /** When the address was last read (ISO), null for a configured one or when never read. */
  checkedAt: string | null;
  /** Why the latest read failed, when it did (the last good address is still returned). */
  error: string | null;
}

const LOOKUP_URL = 'https://api.ipify.org/?format=json';
const LOOKUP_TIMEOUT_MS = 8_000;
const FRESH_MS = 60 * 60_000;
const RETRY_MS = 60_000;

function parseIpv4(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v);
  return m && m.slice(1).every((o) => Number(o) <= 255) ? v : null;
}

/**
 * The server's outbound IPv4 address, for the Settings page to show next to "restrict the key to this server's IP".
 * It asks a public what-is-my-IP service because that is exactly what an exchange would see (the API prefers IPv4,
 * see `common/network.ts`). Cached for an hour; a failed refresh keeps the last good address; `SERVER_PUBLIC_IP`
 * overrides the lookup. Read-only, sends nothing about the user.
 */
@Injectable()
export class ServerIpService {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly configured: string | null;
  private good: { ipv4: string; checkedAt: number } | null = null;
  private lastError: string | null = null;
  private lastAttemptAt: number | null = null;
  private inflight: Promise<void> | null = null;

  constructor(@Optional() @Inject(SERVER_IP_OPTIONS) options?: Partial<ServerIpOptions>) {
    this.fetchFn = options?.fetchFn ?? fetch;
    this.now = options?.now ?? Date.now;
    this.configured = parseIpv4(options && 'configured' in options ? options.configured : process.env.SERVER_PUBLIC_IP);
  }

  async get(): Promise<ServerIp> {
    if (this.configured) return { ipv4: this.configured, source: 'configured', checkedAt: null, error: null };
    const t = this.now();
    const stale = !this.good || t - this.good.checkedAt >= FRESH_MS;
    const mayAsk = this.lastAttemptAt === null || t - this.lastAttemptAt >= RETRY_MS || (this.good !== null && this.lastError === null);
    if (stale && mayAsk) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
    }
    if (this.inflight) await this.inflight;
    return this.snapshot();
  }

  private async refresh(): Promise<void> {
    this.lastAttemptAt = this.now();
    try {
      const body = (await getPublicJson(this.fetchFn, 'IP lookup', LOOKUP_URL, LOOKUP_TIMEOUT_MS)) as { ip?: unknown } | null;
      const ipv4 = parseIpv4(body?.ip);
      if (!ipv4) throw new Error('IP lookup: the answer was not an IPv4 address');
      this.good = { ipv4, checkedAt: this.now() };
      this.lastError = null;
    } catch (err) {
      this.lastError = String((err as Error)?.message ?? err);
    }
  }

  private snapshot(): ServerIp {
    return {
      ipv4: this.good?.ipv4 ?? null,
      source: this.good ? 'lookup' : null,
      checkedAt: this.good ? new Date(this.good.checkedAt).toISOString() : null,
      error: this.lastError,
    };
  }
}
