import { Controller, Get, Param, Body, Post, Query, UseGuards } from '@nestjs/common';
import { ExecutionService } from './execution.service';

@Controller('execution')
export class ExecutionController {
  constructor(private readonly executionService: ExecutionService) {}

  @Get('orders')
  listOrders(@Query('exchange') exchange?: string) {
    return this.executionService.getOpenOrders(exchange);
  }

  @Get('orders/:id')
  getOrder(@Param('id') id: string) {
    const order = this.executionService.getOrder(id);
    if (!order) return { message: 'Order not found', id };
    return order;
  }

  @Get('config')
  @Get('config/status')
  status() {
    return { configured: this.executionService.isLiveConfigured() };
  }

  @Post('place')
  async placeOrder(@Body() body: { exchange: string; side: 'buy' | 'sell'; size: number; price?: number; type?: 'market' | 'limit' }) {
    const result = await this.executionService.placeOrder(body);
    return { order: result.order, fill: result.fill ?? null };
  }

  @Post('cancel/:id')
  async cancelOrder(@Param('id') id: string) {
    const result = await this.executionService.cancelOrder(id);
    return { order: result ?? { id, status: 'not_found' } };
  }
}
