import { Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { CREDENTIAL_VAULT, createVaultFromEnv } from './credential-vault';
import { CredentialsRepository } from './credentials.repository';
import { ExchangeKeyValidator } from './exchange-key-validator';
import { LimitsService } from './limits.service';

/** Settings building blocks with no dependency on the execution layer (avoids a module cycle). */
@Module({
  providers: [
    CredentialsRepository,
    AuditService,
    LimitsService,
    { provide: ExchangeKeyValidator, useFactory: () => new ExchangeKeyValidator() },
    { provide: CREDENTIAL_VAULT, useFactory: () => createVaultFromEnv() },
  ],
  exports: [CredentialsRepository, AuditService, LimitsService, ExchangeKeyValidator, CREDENTIAL_VAULT],
})
export class SettingsCoreModule {}
