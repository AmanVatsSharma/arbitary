import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { ArbitrageSettings, TraderMode } from '@arb-monitor/shared-types';
import { DatabaseService } from '../database/database.service';
import { defaultSettings, parseSettingsUpdate, restoreSettings } from './settings';

export class SettingsValidationError extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join(' '));
    this.name = 'SettingsValidationError';
  }
}

const save = `INSERT INTO arb_settings (key, value) VALUES ('arbitrage', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;

/**
 * The settings the scanner and the auto-trader share, kept in memory (so the scan loop never waits for the database)
 * and in the `arb_settings` table. Live mode is never resumed after a restart (see `restoreSettings`).
 */
@Injectable()
export class ArbitrageSettingsService implements OnModuleInit {
  private readonly logger = new Logger(ArbitrageSettingsService.name);
  private current: ArbitrageSettings = defaultSettings();

  constructor(private readonly db: DatabaseService) {}

  async onModuleInit(): Promise<void> {
    await this.load();
  }

  async load(): Promise<void> {
    try {
      const res = await this.db.query(`SELECT value FROM arb_settings WHERE key = 'arbitrage'`);
      this.current = restoreSettings(res?.rows[0]?.value);
      if (res?.rows[0]?.value?.mode === 'live') this.logger.warn('Live trading was on before the restart; it is off now and must be switched on again.');
    } catch (err) {
      this.logger.warn(`Could not read the arbitrage settings, using the defaults: ${(err as Error).message}`);
    }
  }

  /** A copy: nothing the caller does to it changes the settings. */
  get(): ArbitrageSettings {
    return JSON.parse(JSON.stringify(this.current)) as ArbitrageSettings;
  }

  /** Validates and saves a partial update. Throws SettingsValidationError, or DatabaseUnavailableError (nothing changes). */
  async update(input: unknown): Promise<ArbitrageSettings> {
    const parsed = parseSettingsUpdate(input, this.current);
    if (parsed.ok === false) throw new SettingsValidationError(parsed.errors);
    await this.db.queryStrict(save, [JSON.stringify(parsed.value)]);
    this.current = parsed.value;
    return this.get();
  }

  /** The mode changes in memory first (the stop button must work with the database down), then is saved if it can be. */
  async setMode(mode: TraderMode): Promise<void> {
    this.current = { ...this.current, mode };
    try {
      await this.db.query(save, [JSON.stringify(this.current)]);
    } catch (err) {
      this.logger.warn(`Could not save the trader mode: ${(err as Error).message}`);
    }
  }
}
