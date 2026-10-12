import {
  BadGatewayException, BadRequestException, Inject, Injectable, Logger, NotImplementedException, OnModuleInit,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { DatabaseService } from '../database/database.service';
import { ALL_VENUES } from '../execution/venues/enabled-venues';
import { KeyCheckError, type KeyPermissions, type VenueCredentials } from '../execution/venues/venue';
import { VenueRegistry } from '../execution/venues/venue-registry';
import { AuditService } from './audit.service';
import { CREDENTIAL_VAULT, CredentialVault } from './credential-vault';
import { checkShape, CREDENTIAL_SHAPE } from './credential-shape';
import { CredentialsRepository } from './credentials.repository';
import { ExchangeKeyValidator, KeyValidationError } from './exchange-key-validator';

export interface ExchangeStatus {
  exchange: ExchangeType;
  label: string;
  connected: boolean;
  keyHint: string | null;
  verifiedAt: string | null;
  permissions: KeyPermissions | null;
  /** Whether orders on this exchange are switched on for this server (ENABLED_VENUES). */
  ordersEnabled: boolean;
  /** Whether this build has an adapter for the exchange at all. */
  available: boolean;
  needsPassphrase: boolean;
  ready: { database: boolean; masterKey: boolean };
  warning?: string;
}

export interface ConnectInput {
  apiKey?: unknown;
  apiSecret?: unknown;
  passphrase?: unknown;
  /** Not needed any more (older pages still send it): a key we cannot inspect is accepted with a warning. */
  tradeOnlyConfirmed?: unknown;
}

@Injectable()
export class CredentialsService implements OnModuleInit {
  private readonly logger = new Logger(CredentialsService.name);

  constructor(
    private readonly repo: CredentialsRepository,
    private readonly validator: ExchangeKeyValidator,
    private readonly venues: VenueRegistry,
    private readonly audit: AuditService,
    private readonly db: DatabaseService,
    @Inject(CREDENTIAL_VAULT) private readonly vault: CredentialVault | null,
  ) {}

  /** Load stored credentials into each exchange's trading code on boot. Never throws; one bad row does not stop the rest. */
  async onModuleInit(): Promise<void> {
    if (!this.vault || !this.db.isReady) {
      this.logger.warn('Credential storage unavailable (no ARB_MASTER_KEY or no database) — trading stays disabled.');
      return;
    }
    for (const exchange of ALL_VENUES) {
      const venue = this.venues.get(exchange);
      if (!venue) continue;
      try {
        const stored = await this.repo.get(exchange);
        if (!stored) {
          this.logger.log(`No ${CREDENTIAL_SHAPE[exchange].label} credentials stored yet.`);
          continue;
        }
        if (stored.masterKeyId !== this.vault.keyId) {
          this.logger.error(`Stored ${CREDENTIAL_SHAPE[exchange].label} credentials were encrypted with a different master key and cannot be used. Re-enter them in Settings.`);
          continue;
        }
        venue.configureCredentials({
          apiKey: this.vault.decrypt(stored.apiKeyEnc, exchange),
          apiSecret: this.vault.decrypt(stored.apiSecretEnc, exchange),
          passphrase: stored.apiPassphraseEnc ? this.vault.decrypt(stored.apiPassphraseEnc, exchange) : undefined,
        });
        this.logger.log(`${CREDENTIAL_SHAPE[exchange].label} credentials loaded (key ending ${stored.keyHint})`);
      } catch (err) {
        this.logger.error(`Could not load stored ${CREDENTIAL_SHAPE[exchange].label} credentials: ${(err as Error).message}`);
      }
    }
  }

  async statusAll(): Promise<ExchangeStatus[]> {
    return Promise.all(ALL_VENUES.map((e) => this.status(e)));
  }

  async status(exchange: ExchangeType): Promise<ExchangeStatus> {
    const shape = CREDENTIAL_SHAPE[exchange];
    const venue = this.venues.get(exchange);
    const base = {
      exchange,
      label: shape.label,
      ordersEnabled: this.venues.isEnabled(exchange),
      available: !!venue,
      needsPassphrase: shape.needsPassphrase,
    };
    const ready = { database: this.db.isReady, masterKey: this.vault !== null };
    if (!ready.database || !ready.masterKey) {
      return { ...base, connected: false, keyHint: null, verifiedAt: null, permissions: null, ready };
    }
    const stored = await this.repo.get(exchange);
    const usable = !!stored && stored.masterKeyId === this.vault!.keyId && !!venue && venue.isConfigured;
    return {
      ...base,
      connected: usable,
      keyHint: stored?.keyHint ?? null,
      verifiedAt: stored ? stored.verifiedAt.toISOString() : null,
      permissions: stored?.permissions ?? null,
      ready,
    };
  }

  async connect(exchange: ExchangeType, input: ConnectInput, ip: string | null): Promise<ExchangeStatus> {
    const shape = CREDENTIAL_SHAPE[exchange];
    const venue = this.venues.get(exchange);
    if (!venue) {
      throw new NotImplementedException({
        code: 'exchange_not_available',
        message: `Connecting ${shape.label} is not available in this version.`,
      });
    }
    const checked = checkShape(exchange, input ?? {});
    if (checked.ok === false) {
      throw new BadRequestException({ code: 'invalid_input', message: checked.message });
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

    const credentials: VenueCredentials = { apiKey: checked.apiKey, apiSecret: checked.apiSecret, passphrase: checked.passphrase };
    let permissions: KeyPermissions;
    try {
      if (exchange === 'binance') permissions = await this.validator.validate(credentials.apiKey, credentials.apiSecret);
      else if (venue.validateKey) permissions = await venue.validateKey(credentials);
      else throw new KeyCheckError('exchange_unreachable', `${shape.label} key checks are not available.`);
    } catch (err) {
      if (err instanceof KeyValidationError || err instanceof KeyCheckError) {
        await this.audit.record({ ip, action: 'settings.exchange.connect', outcome: 'rejected', detail: { exchange, code: err.code } });
        if (err.code === 'binance_unreachable' || err.code === 'exchange_unreachable') {
          throw new BadGatewayException({ code: err.code, message: err.message });
        }
        throw new UnprocessableEntityException({ code: err.code, message: err.message });
      }
      throw err;
    }

    // What the key may do never stops it being stored: the owner chooses the key. It is warned about below and recorded in the audit log.
    await this.repo.put({
      exchange,
      apiKeyEnc: this.vault.encrypt(credentials.apiKey, exchange),
      apiSecretEnc: this.vault.encrypt(credentials.apiSecret, exchange),
      apiPassphraseEnc: credentials.passphrase !== undefined ? this.vault.encrypt(credentials.passphrase, exchange) : null,
      keyHint: credentials.apiKey.slice(-4),
      masterKeyId: this.vault.keyId,
      permissions,
      verifiedAt: new Date(),
    });
    venue.configureCredentials(credentials);
    await this.audit.record({
      ip,
      action: 'settings.exchange.connect',
      outcome: 'ok',
      detail: {
        exchange,
        keyHint: credentials.apiKey.slice(-4),
        ipRestricted: permissions.ipRestricted,
        spotTrading: permissions.spotTrading,
        withdrawalsEnabled: permissions.withdrawalsEnabled,
        withdrawalsUnknown: permissions.withdrawalsUnknown === true,
      },
    });

    const status = await this.status(exchange);
    const warnings: string[] = [];
    if (permissions.withdrawalsEnabled) {
      warnings.push(`This key can withdraw funds from ${shape.label}. It was accepted, but nothing here needs that permission: if you do not need it, remove it on the key.`);
    } else if (permissions.withdrawalsUnknown) {
      warnings.push(`${shape.label} does not show whether this key can withdraw funds, so it could not be checked.`);
    }
    if (!permissions.spotTrading) {
      warnings.push(`This key cannot place spot orders on ${shape.label}: orders will be refused by the exchange until spot trading is enabled on the key. Balances and prices still work.`);
    }
    if (!permissions.ipRestricted) {
      warnings.push(
        exchange === 'binance'
          ? "This key is not restricted to specific IP addresses. Restrict it to this server's IP address in Binance so a leaked key cannot be used from anywhere else."
          : `${shape.label} does not tell us whether this key is restricted to specific IP addresses. Restrict it to this server's IP address in ${shape.label} so a leaked key cannot be used from anywhere else.`,
      );
    }
    warnings.push(...(permissions.notes ?? []));
    return warnings.length ? { ...status, warning: warnings.join(' ') } : status;
  }

  async disconnect(exchange: ExchangeType, ip: string | null): Promise<ExchangeStatus> {
    if (this.db.isReady) await this.repo.delete(exchange);
    this.venues.get(exchange)?.clearCredentials();
    await this.audit.record({ ip, action: 'settings.exchange.disconnect', outcome: 'ok', detail: { exchange } });
    return this.status(exchange);
  }
}
