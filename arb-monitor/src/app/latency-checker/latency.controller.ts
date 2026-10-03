import { Controller, Get, Param } from '@nestjs/common';
import { LatencyService } from './latency.service';

@Controller('latency')
export class LatencyController {
  constructor(private readonly svc: LatencyService) {}

  @Get('latest')
  getLatest() {
    return this.svc.getLatest();
  }

  @Get('summary')
  getSummary() {
    return this.svc.getSummary();
  }

  @Get('history')
  getHistory() {
    return this.svc.getHistory();
  }

  @Get('history/:exchange')
  getHistoryFor(@Param('exchange') exchange: string) {
    return this.svc.getHistory()[exchange] ?? [];
  }
}
