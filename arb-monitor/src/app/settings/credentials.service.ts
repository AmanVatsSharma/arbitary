import {
  BadGatewayException, BadRequestException, Inject, Injectable, Logger, OnModuleInit,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { BinanceExecutionStrategy } from '../execution/binance-execution.strategy';
import { AuditService } from './audit.service';
import { CREDENTIAL_VAULT, CredentialVault } from './credential-vault';
import { CredentialsRepository } from './credentials.repository';
import { ExchangeKeyValidator, KeyPermissions, KeyValidationError } from './exchange-key-validator';

const EXCHANGE = 'binance';
const KEY_RE = /^[A-Za-z0-9]{32,128}$/;

export interface ExchangeStatus {
  exchange: 'binance';
  connected: boolean;
  keyHint: string | null;
  verifiedAt: string | null;
  permissions: KeyPermissions | null;
  ready: { database: boolean; masterKey: boolean };
  warning?: string;
}

@Injectable()
export class CredentialsService implements OnModuleInit {
  private readonly logger = new Logger(CredentialsService.name);

  constructor(
    private readonly repo: CredentialsRepository,
    private readonly validator: ExchangeKeyValidator,
    private readonly strategy: BinanceExecutionStrategy,
    private readonly audit: AuditService,
    private readonly db: DatabaseService,
    @Inject(CREDENTIAL_VAULT) private readonly vault: CredentialVault | null,
  ) {}

  /** Load stored credentials into the trading code on boot. Never throws. */
  async onModuleInit(): Promise<void> {
    if (!this.vault || !this.db.isReady) {
      this.logger.warn('Credential storage unavailable (no ARB_MASTER_KEY or no database) — trading stays disabled.');
      return;
    }
    try {
      const stored = await this.repo.get(EXCHANGE);
      if (!stored) {
        this.logger.log('No exchange credentials stored yet — connect Binance in Settings.');
        return;
      }
      if (stored.masterKeyId !== this.vault.keyId) {
        this.logger.error('Stored credentials were encrypted with a different master key and cannot be used. Re-enter them in Settings.');
        return;
      }
      this.strategy.configure(this.vault.decrypt(stored.apiKeyEnc), this.vault.decrypt(stored.apiSecretEnc));
      this.logger.log(`Binance credentials loaded (key ending ${stored.keyHint})`);
    } catch (err) {
      this.logger.error(`Could not load stored credentials: ${(err as Error).message}`);
    }
  }

  async status(): Promise<ExchangeStatus> {
    const ready = { database: this.db.isReady, masterKey: this.vault !== null };
    if (!ready.database || !ready.masterKey) {
      return { exchange: EXCHANGE, connected: false, keyHint: null, verifiedAt: null, permissions: null, ready };
    }
    const stored = await this.repo.get(EXCHANGE);
    const usable = !!stored && stored.masterKeyId === this.vault!.keyId && this.strategy.isConfigured;
    return {
      exchange: EXCHANGE,
      connected: usable,
      keyHint: stored?.keyHint ?? null,
      verifiedAt: stored ? stored.verifiedAt.toISOString() : null,
      permissions: stored?.permissions ?? null,
      ready,
    };
  }

  async connect(apiKey: unknown, apiSecret: unknown, ip: string | null): Promise<ExchangeStatus> {
    if (typeof apiKey !== 'string' || typeof apiSecret !== 'string') {
      throw new BadRequestException({ code: 'invalid_input', message: 'apiKey and apiSecret are required.' });
    }
    const key = apiKey.trim();
    const secret = apiSecret.trim();
    if (!KEY_RE.test(key) || !KEY_RE.test(secret)) {
      throw new BadRequestException({
        code: 'invalid_input',
        message: 'The API key and secret must each be 32–128 letters and digits, exactly as Binance shows them.',
      });
    }
    if (!this.vault) {
      throw new ServiceUnavailableException({
        code: 'master_key_missing',
        message: 'The server has no encryption key configured (ARB_MASTER_KEY), so keys cannot be stored.',
      });
    }
    if (!this.db.isReady) {
      throw new ServiceUnavailableException({
        code: 'database_unavailable',
        message: 'The database is unavailable, so keys cannot be stored.',
      });
    }

    let permissions: KeyPermissions;
    try {
      permissions = await this.validator.validate(key, secret);
    } catch (err) {
      if (err instanceof KeyValidationError) {
        await this.audit.record({ ip, action: 'settings.exchange.connect', outcome: 'rejected', detail: { code: err.code } });
        if (err.code === 'binance_unreachable') {
          throw new BadGatewayException({ code: err.code, message: err.message });
        }
        throw new UnprocessableEntityException({ code: err.code, message: err.message });
      }
      throw err;
    }

    await this.repo.put({
      exchange: EXCHANGE,
      apiKeyEnc: this.vault.encrypt(key),
      apiSecretEnc: this.vault.encrypt(secret),
      keyHint: key.slice(-4),
      masterKeyId: this.vault.keyId,
      permissions,
      verifiedAt: new Date(),
    });
    this.strategy.configure(key, secret);
    await this.audit.record({
      ip,
      action: 'settings.exchange.connect',
      outcome: 'ok',
      detail: { keyHint: key.slice(-4), ipRestricted: permissions.ipRestricted },
    });

    const status = await this.status();
    return permissions.ipRestricted
      ? status
      : {
          ...status,
          warning:
            "This key is not restricted to specific IP addresses. Restrict it to this server's IP address in Binance so a leaked key cannot be used from anywhere else.",
        };
  }

  async disconnect(ip: string | null): Promise<ExchangeStatus> {
    if (this.db.isReady) await this.repo.delete(EXCHANGE);
    this.strategy.disconnect();
    await this.audit.record({ ip, action: 'settings.exchange.disconnect', outcome: 'ok' });
    return this.status();
  }
}
