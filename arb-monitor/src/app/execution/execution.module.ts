import { Module } from '@nestjs/common';
import { MarketStreamModule } from '../market/market-stream.module';
import { SettingsCoreModule } from '../settings/settings-core.module';
import { BinanceExecutionStrategy } from './binance-execution.strategy';
import { ExecutionController } from './execution.controller';
import { ExecutionService } from './execution.service';
import { ExecutionStrategy } from './execution.strategy';
import { GuardrailService } from './guardrail.service';
import { WsEventsGateway } from './ws-events.gateway';

/**
 * Credentials come from the database (SettingsModule/CredentialsService), never from
 * environment variables. Module graph: Settings → Execution → SettingsCore (no cycle).
 */
@Module({
  imports: [SettingsCoreModule, MarketStreamModule],
  controllers: [ExecutionController],
  providers: [
    ExecutionService,
    WsEventsGateway,
    BinanceExecutionStrategy,
    GuardrailService,
    { provide: ExecutionStrategy, useExisting: BinanceExecutionStrategy },
  ],
  exports: [ExecutionService, WsEventsGateway, BinanceExecutionStrategy],
})
export class ExecutionModule {}
