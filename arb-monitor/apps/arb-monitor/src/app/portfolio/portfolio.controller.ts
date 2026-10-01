import { Controller, Get, UseGuards } from '@nestjs/common';
import { PortfolioService } from './portfolio.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('api/v1/portfolio')
@UseGuards(JwtAuthGuard)
export class PortfolioController {
  constructor(private readonly portfolioService: PortfolioService) {}

  @Get('snapshot')
  getSnapshot() {
    return this.portfolioService.getSnapshot();
  }

  @Get('positions')
  getPositions() {
    return this.portfolioService.getSnapshot().positions;
  }

  @Get('risk')
  getRisk() {
    return this.portfolioService.getRiskMetrics();
  }
}
