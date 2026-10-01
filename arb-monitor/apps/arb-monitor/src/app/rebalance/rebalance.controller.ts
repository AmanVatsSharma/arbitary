import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { RebalanceService } from './rebalance.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('api/v1/rebalance')
@UseGuards(JwtAuthGuard)
export class RebalanceController {
  constructor(private readonly rebalanceService: RebalanceService) {}

  @Post('portfolio/:portfolioId')
  trigger(@Param('portfolioId') portfolioId: string) {
    return this.rebalanceService.rebalance({ portfolioId, mode: 'rebalance', targets: [], tolerance: 0.01 });
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.rebalanceService.get(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string) {
    return this.rebalanceService.cancel(id);
  }

  @Get()
  list() {
    return this.rebalanceService.list();
  }
}
