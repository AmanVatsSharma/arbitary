import { Module } from '@nestjs/common';
import { TradesController } from './trades.controller';
import { ReportsController } from '../reports/reports.controller';
import { ExecutionModule } from '../execution/execution.module';
import { PnlModule } from '../pnl-calculator/pnl.module';
import { ReportingModule } from '../reporting/reporting.module';

@Module({
  imports: [ExecutionModule, PnlModule, ReportingModule],
  controllers: [TradesController, ReportsController],
})
export class TradesModule {}

