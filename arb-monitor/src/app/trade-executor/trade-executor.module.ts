import { Module } from '@nestjs/common';
import { TradeExecutorService } from './trade-executor.service';
import { ExecutionModule } from '../execution/execution.module';

@Module({
  imports: [ExecutionModule],
  providers: [TradeExecutorService],
  exports: [TradeExecutorService],
})
export class TradeExecutorModule {}
