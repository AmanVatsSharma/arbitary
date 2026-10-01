import { Controller, Get, Param, Query, UseGuards, Request } from '@nestjs/common';
import { ExchangeService } from './exchange.service';

@Controller('exchange')
export class ExchangeController {
  constructor(private readonly exchangeService: ExchangeService) {}

  @Get('status')
  getStatus() {
    return this.exchangeService.getAllSummaries();
  }

  @Get('status/:exchange')
  getExchangeStatus(@Param('exchange') exchange: string) {
    return this.exchangeService.getConnectionStatus(exchange as any);
  }

  @Get('latency')
  getLatency() {
    return this.exchangeService.getAllSummaries();
  }

  @Get('latency/:exchange')
  getExchangeLatency(@Param('exchange') exchange: string) {
    return this.exchangeService.getLatencySummary(exchange as any);
  }
}
