import { Controller, Get, Query } from '@nestjs/common';
import { BinanceService } from './binance.service';

@Controller('binance')
export class BinanceController {
  constructor(private readonly svc: BinanceService) {}

  @Get('ticker')
  async getTicker(@Query('symbol') symbol = 'BTCUSDT') {
    return this.svc.getTicker(symbol);
  }

  @Get('orderbook')
  async getOrderBook(
    @Query('symbol') symbol = 'BTCUSDT',
    @Query('limit') limit = '20',
  ) {
    return this.svc.getOrderBook(symbol, parseInt(limit, 10));
  }

  @Get('trades')
  async getRecentTrades(
    @Query('symbol') symbol = 'BTCUSDT',
    @Query('limit') limit = '50',
  ) {
    return this.svc.getRecentTrades(symbol, parseInt(limit, 10));
  }
}
