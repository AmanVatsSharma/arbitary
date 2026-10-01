import { Module } from '@nestjs/common';
import { ReportingService } from './reporting.service';
import { ReportsController } from './reporting.controller';
import { PnlModule } from '../pnl-calculator/pnl.module';
import { TradeExecutorModule } from '../trade-executor/trade-executor.module';
import { ArbitrageModule } from '../arbitrage/arbitrage.module';

@Module({
  imports: [PnlModule, TradeExecutorModule, ArbitrageModule],
  controllers: [ReportsController],
  providers: [ReportingService],
  exports: [ReportingService],
})
export class ReportingModule {}
