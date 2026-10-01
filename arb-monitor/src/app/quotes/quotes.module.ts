import { Module } from '@nestjs/common';
import { MarketStreamModule } from '../market/market-stream.module';
import { ArbitrageService } from './arbitrage.service';
import { MultiExchangeQuotesService } from './multi-exchange-quotes.service';

@Module({
  imports: [MarketStreamModule],
  providers: [ArbitrageService, MultiExchangeQuotesService],
  exports: [MultiExchangeQuotesService],
})
export class QuotesModule {}
