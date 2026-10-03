import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DEFAULT_LIMITS, OrderLimits, parseLimits } from './limits';

@Injectable()
export class LimitsService {
  constructor(private readonly db: DatabaseService) {}

  /** Stored limits, or safe defaults. Throws DatabaseUnavailableError when the DB is down (fail closed). */
  async get(): Promise<OrderLimits> {
    const res = await this.db.queryStrict(`SELECT value FROM arb_settings WHERE key = 'limits'`);
    const raw = res.rows[0]?.value;
    if (!raw) return DEFAULT_LIMITS;
    try {
      return parseLimits(raw);
    } catch {
      return DEFAULT_LIMITS; // a corrupt row must never loosen the limits
    }
  }

  async put(input: unknown): Promise<OrderLimits> {
    const limits = parseLimits(input);
    await this.db.queryStrict(
      `INSERT INTO arb_settings (key, value) VALUES ('limits', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(limits)],
    );
    return limits;
  }
}
