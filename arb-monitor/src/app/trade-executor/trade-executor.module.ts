import { Module } from '@nestjs/common';
import { TradeExecutorService } from './trade-executor.service';
import { ExecutionModule } from '../execution/execution.module';
import { RiskModule } from '../risk/risk.module';

@Module({
  imports: [ExecutionModule, RiskModule],
  providers: [TradeExecutorService],
  exports: [TradeExecutorService],
})
export class TradeExecutorModule {}
