import { Module } from '@nestjs/common';
import { LatencyCheckerModule } from '../latency-checker/latency-checker.module';
import { MarketStreamModule } from '../market/market-stream.module';
import { QuotesModule } from '../quotes/quotes.module';
import { StreamController } from './stream.controller';

@Module({
  imports: [LatencyCheckerModule, MarketStreamModule, QuotesModule],
  controllers: [StreamController],
})
export class StreamModule {}
