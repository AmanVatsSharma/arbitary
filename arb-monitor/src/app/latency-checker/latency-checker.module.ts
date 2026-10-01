import { Module } from '@nestjs/common';
import { LatencyController } from './latency.controller';
import { LatencyService } from './latency.service';

@Module({
  controllers: [LatencyController],
  providers: [LatencyService],
  exports: [LatencyService],
})
export class LatencyCheckerModule {}
