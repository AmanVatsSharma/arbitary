import { Controller, Get, Post, Body, Param, UseGuards, Request } from '@nestjs/common';
import { RiskService } from './risk.service';

@Controller('risk')
export class RiskController {
  constructor(private readonly riskService: RiskService) {}

  @Get('limits')
  getLimits() {
    return this.riskService.getLimits();
  }

  @Post('limits')
  setLimits(@Body() limits: any) {
    return this.riskService.configure(limits);
  }

  @Get('limits/:exchange')
  getExchangeLimits(@Param('exchange') _exchange: string) {
    return this.riskService.getLimits();
  }
}
