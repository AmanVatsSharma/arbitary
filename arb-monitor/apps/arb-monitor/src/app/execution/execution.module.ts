import { Module } from '@nestjs/common';
import { ExecutionService } from './execution.service';
import { ExecutionController } from './execution.controller';
import { BinanceExecutionStrategy } from './strategies/binance-execution.strategy';
import { OkxExecutionStrategy } from './strategies/okx-execution.strategy';
import { KuCoinExecutionStrategy } from './strategies/kucoin-execution.strategy';
import { MexcExecutionStrategy } from './strategies/mexc-execution.strategy';

@Module({
  imports: [],
  controllers: [ExecutionController],
  providers: [ExecutionService, BinanceExecutionStrategy, OkxExecutionStrategy, KuCoinExecutionStrategy, MexcExecutionStrategy],
  exports: [ExecutionService],
})
export class ExecutionModule {}
