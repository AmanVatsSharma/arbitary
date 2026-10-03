import { Controller, Get } from '@nestjs/common';
import type { PortfolioSummary, Balance, Position } from '@arb-monitor/shared-types';
import { PortfolioService } from './portfolio.service';

@Controller('portfolio')
export class PortfolioController {
  constructor(private readonly portfolio: PortfolioService) {}

  @Get('summary')
  getSummary(): Promise<PortfolioSummary> {
    return this.portfolio.getSummary();
  }

  @Get('positions')
  getPositions(): Position[] {
    return this.portfolio.getPositions();
  }

  @Get('balances')
  async getBalances(): Promise<Balance[]> {
    await this.portfolio.refresh();
    return this.portfolio.getBalances().flatMap((eb) =>
      Object.entries(eb.balances).map(([asset, bal]) => ({ ...bal, asset })),
    );
  }
}
