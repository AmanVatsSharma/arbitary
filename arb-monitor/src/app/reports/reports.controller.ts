import { Controller, Get, Query } from '@nestjs/common';
import type { TradeReport } from '@arb-monitor/shared-types';
import { ReportingService } from '../reporting/reporting.service';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reporting: ReportingService) {}

  @Get('trades')
  async getTradeReport(): Promise<TradeReport> {
    return this.reporting.generateTradeReport();
  }

  @Get('performance')
  async getPerformance() {
    const summary = await this.reporting.getDashboardSummary();
    return {
      dailyPnl: summary.todayPnl,
      weeklyPnl: summary.cumulativePnl,
      monthlyPnl: summary.cumulativePnl,
      allTimePnl: summary.cumulativePnl,
      maxDrawdown: summary.maxDrawdown,
      sharpeRatio: summary.sharpeRatio,
      profitFactor: 0,
    };
  }

  @Get('export')
  async exportReport(@Query('format') format: string = 'json') {
    const data = await this.reporting.getExportData();
    if (format === 'csv') {
      const rows = data.trades
        .map((t) => `${t.timestamp},${t.tradeId},${t.netPnl.toFixed(4)}`)
        .join('\n');
      const csv = 'timestamp,tradeId,netPnl\n' + rows;
      return { format, data: csv, filename: `report-${Date.now()}.csv` };
    }
    return { format, data, filename: `report-${Date.now()}.json` };
  }
}

