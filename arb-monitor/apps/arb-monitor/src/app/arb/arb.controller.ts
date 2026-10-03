import { Controller, Get, Post, Param, UseGuards } from '@nestjs/common';
import { ArbService } from './arb.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('api/v1/arb')
@UseGuards(JwtAuthGuard)
export class ArbController {
  constructor(private readonly arbService: ArbService) {}

  @Get('scan')
  scan() {
    return this.arbService.scan();
  }

  @Post('execute/:opportunityId')
  execute(@Param('opportunityId') opportunityId: string) {
    return this.arbService.execute(opportunityId);
  }

  @Get('history')
  history() {
    return this.arbService.getHistory();
  }
}
