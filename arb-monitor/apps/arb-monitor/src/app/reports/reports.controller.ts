import { Controller, Get, UseGuards, Request } from '@nestjs/common';
import { ReportsService } from './reports.service';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('trade')
  getTradeReport() {
    return this.reportsService.getTradeReport();
  }

  @Get('session')
  getSessionStats() {
    return this.reportsService.getSessionStats();
  }
}
