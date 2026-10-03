import { Module } from '@nestjs/common';
import { BinanceModule } from '../binance/binance.module';
import { MarketStreamService } from './market-stream.service';

@Module({
  imports: [BinanceModule],
  providers: [MarketStreamService],
  exports: [MarketStreamService],
})
export class MarketStreamModule {}
