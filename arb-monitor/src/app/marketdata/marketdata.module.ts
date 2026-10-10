import { Module } from '@nestjs/common';
import { MarketDataController } from './marketdata.controller';
import { MarketDataService } from './marketdata.service';

@Module({
  controllers: [MarketDataController],
  providers: [MarketDataService],
  exports: [MarketDataService],
})
export class MarketDataModule {}
