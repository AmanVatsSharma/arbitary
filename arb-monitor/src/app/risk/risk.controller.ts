import { Controller, Get, Param, Body, Post, UseGuards } from '@nestjs/common';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { RiskService } from './risk.service';

@Controller('risk')
export class RiskController {
  constructor(private readonly riskService: RiskService) {}

  @Get('limits')
  getLimits() {
    return {
      maxOrderSize: this.riskService.getMaxOrderSize(),
      minBalanceRequired: this.riskService.getMinBalanceRequired(),
    };
  }

  @Post('check')
  checkOrder(@Body() body: { exchange: ExchangeType; side: 'buy' | 'sell'; size: number; balance?: number }) {
    return this.riskService.checkOrder(body.exchange, body.side, body.size, body.balance);
  }
}
