import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ExecutionService } from './execution.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('api/v1/execution')
@UseGuards(JwtAuthGuard)
export class ExecutionController {
  constructor(private readonly executionService: ExecutionService) {}

  @Post('orders')
  submitOrder(@Body() body: Record<string, unknown>) {
    return this.executionService.submitOrder(body);
  }

  @Post('orders/:orderId/cancel')
  cancelOrder(@Param('orderId') orderId: string) {
    return this.executionService.cancelOrder(orderId);
  }

  @Get('orders/:orderId')
  getOrder(@Param('orderId') orderId: string) {
    return this.executionService.getOrder(orderId);
  }

  @Get('orders')
  getOpenOrders(@Query('exchange') exchange?: string) {
    return this.executionService.getOpenOrders(exchange);
  }
}
