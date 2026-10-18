import { Module } from '@nestjs/common';
import { ExecutionModule } from '../execution/execution.module';
import { LatencyCheckerModule } from '../latency-checker/latency-checker.module';
import { MarketDataModule } from '../marketdata/marketdata.module';
import { ScannerModule } from '../scanner/scanner.module';
import { SettingsCoreModule } from '../settings/settings-core.module';
import { ArbitrageSettingsModule } from './arbitrage-settings.module';
import { DataController } from './data.controller';
import { TraderController } from './trader.controller';
import { TraderService } from './trader.service';

@Module({
  imports: [ScannerModule, MarketDataModule, ExecutionModule, SettingsCoreModule, ArbitrageSettingsModule, LatencyCheckerModule],
  controllers: [TraderController, DataController],
  providers: [TraderService],
  exports: [TraderService],
})
export class TraderModule {}
