import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportingModule } from '../reporting/reporting.module';

@Module({
  imports: [ReportingModule],
  controllers: [ReportsController],
})
export class ReportsModule {}

