import { Module } from '@nestjs/common';
import { LatencyCheckerModule } from '../latency-checker/latency-checker.module';
import { MarketStreamModule } from '../market/market-stream.module';
import { HealthController } from './health.controller';

@Module({
  imports: [LatencyCheckerModule, MarketStreamModule],
  controllers: [HealthController],
})
export class HealthModule {}
