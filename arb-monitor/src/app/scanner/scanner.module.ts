import { Module } from '@nestjs/common';
import { InstrumentsModule } from '../instruments/instruments.module';
import { LatencyCheckerModule } from '../latency-checker/latency-checker.module';
import { MarketDataModule } from '../marketdata/marketdata.module';
import { ArbitrageSettingsModule } from '../trader/arbitrage-settings.module';
import { ScannerController } from './scanner.controller';
import { ScannerService } from './scanner.service';

@Module({
  imports: [InstrumentsModule, MarketDataModule, LatencyCheckerModule, ArbitrageSettingsModule],
  controllers: [ScannerController],
  providers: [ScannerService],
  exports: [ScannerService],
})
export class ScannerModule {}
