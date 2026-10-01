import { Controller, Get } from '@nestjs/common';
import { ReportingService } from './reporting.service';
import type { SessionStats } from '@arb-monitor/shared-types';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reporting: ReportingService) {}

  @Get('summary')
  getSummary() {
    return this.reporting.getDashboardSummary();
  }

  @Get('trades')
  getTrades() {
    return this.reporting.generateTradeReport();
  }

  @Get('stats')
  getStats(): SessionStats {
    return this.reporting.getSessionStats();
  }

  @Get('spreads')
  getSpreads() {
    return this.reporting.generateSpreadReport([]);
  }

  @Get('export')
  export() {
    return {
      format: 'json',
      data: this.reporting.getExportData(),
      filename: `report-${new Date().toISOString().slice(0, 10)}.json`,
    };
  }
}
