import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

export type AuditOutcome = 'ok' | 'rejected' | 'error';

export interface AuditEntry {
  id: number;
  at: string;
  ip: string | null;
  action: string;
  outcome: AuditOutcome;
  detail: Record<string, unknown>;
}

const SENSITIVE = /secret|api[-_]?key|password|passphrase|token|authorization|signature/i;
const MAX_STRING = 300;

/** Redacts anything credential-like and bounds sizes. Never throws. */
export function sanitizeDetail(value: unknown, depth = 0): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (typeof value === 'object') {
    if (depth >= 3) return '[truncated]';
    if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitizeDetail(v, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k) ? '[redacted]' : sanitizeDetail(v, depth + 1);
    }
    return out;
  }
  return String(typeof value === 'symbol' ? value.toString() : value);
}

/** The site is open to everyone, so the audit list shows only a masked address. */
export function maskIp(ip: string | null): string | null {
  if (ip === null) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.replace(/\.\d{1,3}$/, '.x');
  if (ip.includes(':')) return `${ip.split(':').slice(0, 3).join(':')}:…`;
  return 'x';
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly db: DatabaseService) {}

  async record(entry: {
    ip?: string | null;
    action: string;
    outcome: AuditOutcome;
    detail?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO arb_audit_log (ip, action, outcome, detail) VALUES ($1, $2, $3, $4::jsonb)`,
        [entry.ip ?? null, entry.action, entry.outcome, JSON.stringify(sanitizeDetail(entry.detail ?? {}))],
      );
    } catch (err) {
      this.logger.warn(`Audit write failed: ${(err as Error).message}`);
    }
  }

  async recent(limit = 20, actionPrefix = ''): Promise<AuditEntry[]> {
    const res = await this.db.query(
      `SELECT id, at, ip, action, outcome, detail FROM arb_audit_log
       WHERE action LIKE $1 ORDER BY id DESC LIMIT $2`,
      [`${actionPrefix}%`, Math.min(Math.max(limit, 1), 100)],
    );
    return (res?.rows ?? []).map((r) => ({
      id: Number(r.id),
      at: new Date(r.at).toISOString(),
      ip: maskIp(r.ip ?? null),
      action: r.action,
      outcome: r.outcome,
      detail: r.detail ?? {},
    }));
  }
}
