import { Controller, Get, Post, Body } from '@nestjs/common';
import { AutoTradeService } from './auto-trade.service';

@Controller('auto-trade')
export class AutoTradeController {
  constructor(private readonly service: AutoTradeService) {}

  @Get('config')
  getConfig() {
    return this.service.getConfig();
  }

  @Post('config')
  updateConfig(@Body() patch: { enabled?: boolean; minSpreadBps?: number; maxPositionSize?: number }) {
    return this.service.updateConfig(patch);
  }

  @Post('evaluate')
  evaluate(@Body() body: { observations: Array<{ exchange: string; price: number; symbol: string }> }) {
    return this.service.evaluate(body.observations);
  }
}
