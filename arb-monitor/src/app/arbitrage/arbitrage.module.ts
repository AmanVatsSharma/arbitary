import { Module } from '@nestjs/common';
import { ArbitrageEngine } from './arbitrage.engine';

@Module({
  providers: [ArbitrageEngine],
  exports: [ArbitrageEngine],
})
export class ArbitrageModule {}
