import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ExchangeService } from './exchange.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('api/v1/exchanges')
@UseGuards(JwtAuthGuard)
export class ExchangeController {
  constructor(private readonly exchangeService: ExchangeService) {}

  @Get()
  list() {
    return this.exchangeService.list();
  }

  @Get(':id/balances')
  balances(@Param('id') id: string) {
    return this.exchangeService.getBalances(id);
  }

  @Get(':id/orderbook')
  orderBook(@Param('id') id: string, @Query('symbol') symbol: string) {
    return this.exchangeService.getOrderBook(id, symbol);
  }

  @Get(':id/trades')
  trades(@Param('id') id: string, @Query('symbol') symbol: string) {
    return this.exchangeService.fetchRecentTrades(id, symbol);
  }
}
