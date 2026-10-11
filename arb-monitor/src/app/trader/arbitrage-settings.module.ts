import { Module } from '@nestjs/common';
import { ArbitrageSettingsService } from './settings.service';
import { ARBITRAGE_SETTINGS } from './tokens';

/** The settings the scanner and the trader share. Its own module, so the scanner does not depend on the trader. */
@Module({
  providers: [ArbitrageSettingsService, { provide: ARBITRAGE_SETTINGS, useExisting: ArbitrageSettingsService }],
  exports: [ArbitrageSettingsService, ARBITRAGE_SETTINGS],
})
export class ArbitrageSettingsModule {}
