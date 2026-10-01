import { Module } from '@nestjs/common';
import { AutoTradeService } from './auto-trade.service';
import { ExecutionModule } from '../execution/execution.module';
import { RiskModule } from '../risk/risk.module';
import { PnlModule } from '../pnl-calculator/pnl.module';

@Module({
  imports: [ExecutionModule, RiskModule, PnlModule],
  providers: [AutoTradeService],
  exports: [AutoTradeService],
})
export class AutoTradeModule {}
