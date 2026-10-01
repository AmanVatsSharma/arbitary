import { Controller, Get, Post, Body, Param, UseGuards, Request } from '@nestjs/common';
import { ExecutionService } from './execution.service';
import type { Order } from '@arb/shared-types';

@Controller('execute')
export class ExecutionController {
  constructor(private readonly executionService: ExecutionService) {}

  @Post()
  async placeOrder(@Body() dto: Partial<Order>) {
    const order: Order = {
      id: `ord-${Date.now()}`,
      exchange: dto.exchange!,
      side: dto.side!,
      type: dto.type ?? 'market',
      size: dto.size!,
      price: dto.price,
      status: 'pending',
      requestedSize: dto.size!,
      filledSize: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      fills: [],
    };
    return this.executionService.execute(order);
  }

  @Post('cancel/:orderId')
  async cancelOrder(@Param('orderId') orderId: string) {
    return this.executionService.cancel(orderId);
  }

  @Get(':orderId')
  async getOrder(@Param('orderId') orderId: string) {
    return this.executionService.getOrder(orderId);
  }

  @Get('open')
  async getOpenOrders(@Request() req: any) {
    const exchange = req.query?.exchange;
    return this.executionService.getOpenOrders(exchange);
  }
}
