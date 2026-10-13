import { Module } from '@nestjs/common';
import { InstrumentsModule } from '../instruments/instruments.module';
import { MarketStreamModule } from '../market/market-stream.module';
import { MicrostructureModule } from '../microstructure/microstructure.module';
import { SettingsCoreModule } from '../settings/settings-core.module';
import { BinanceExecutionStrategy } from './binance-execution.strategy';
import { ExecutionController } from './execution.controller';
import { ExecutionService } from './execution.service';
import { GuardrailService } from './guardrail.service';
import { BitgetVenue } from './venues/bitget/bitget-venue';
import { parseEnabledVenues } from './venues/enabled-venues';
import { KucoinVenue } from './venues/kucoin/kucoin-venue';
import { MexcVenue } from './venues/mexc/mexc-venue';
import { OkxVenue } from './venues/okx/okx-venue';
import { VenueRegistry } from './venues/venue-registry';
import { WsEventsGateway } from './ws-events.gateway';

/**
 * Credentials come from the database (SettingsModule/CredentialsService), never from
 * environment variables. Module graph: Settings → Execution → SettingsCore (no cycle).
 * ENABLED_VENUES (default "binance") decides which exchanges may place orders at all.
 */
@Module({
  imports: [SettingsCoreModule, MarketStreamModule, MicrostructureModule, InstrumentsModule],
  controllers: [ExecutionController],
  providers: [
    ExecutionService,
    WsEventsGateway,
    BinanceExecutionStrategy,
    GuardrailService,
    {
      provide: VenueRegistry,
      useFactory: (binance: BinanceExecutionStrategy) =>
        new VenueRegistry([binance, new OkxVenue(), new KucoinVenue(), new MexcVenue(), new BitgetVenue()], parseEnabledVenues(process.env.ENABLED_VENUES)),
      inject: [BinanceExecutionStrategy],
    },
  ],
  exports: [ExecutionService, WsEventsGateway, BinanceExecutionStrategy, VenueRegistry],
})
export class ExecutionModule {}
