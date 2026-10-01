import { Controller, Get, Post, Body } from '@nestjs/common';
import { AutoTraderService, AutoTraderConfig } from './auto-trade.service';

@Controller('auto-trade')
export class AutoTraderController {
  constructor(private readonly autoTraderService: AutoTraderService) {}

  @Get('config')
  getConfig() {
    return this.autoTraderService.getConfig();
  }

  @Post('config')
  setConfig(@Body() patch: Partial<AutoTraderConfig>) {
    return this.autoTraderService.updateConfig(patch);
  }

  @Post('start')
  start() {
    this.autoTraderService.start();
    return { status: 'started' };
  }

  @Post('stop')
  stop() {
    this.autoTraderService.stop();
    return { status: 'stopped' };
  }

  @Get('opportunities')
  getLastOpportunities() {
    return this.autoTraderService.getLastOpportunities();
  }
}
