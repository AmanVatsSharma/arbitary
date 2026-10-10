import { Controller, Get, Param, Body, Post, Query, Req } from '@nestjs/common';
import type { PlaceOrderRequest } from '@arb-monitor/shared-types';
import { clientIp, RequestLike } from '../settings/client-ip';
import { ExecutionService } from './execution.service';

@Controller('execution')
export class ExecutionController {
  constructor(private readonly executionService: ExecutionService) { }

  /** Live account balances of one exchange (?exchange=okx; Binance by default). */
  @Get('account')
  getAccount(@Query('exchange') exchange?: string) {
    return this.executionService.getAccountBalance(exchange);
  }

  /** Live Binance trade history for the default symbol. */
  @Get('my-trades')
  getMyTrades(@Query('limit') limit?: string) {
    const n = limit ? parseInt(limit, 10) : 20;
    return this.executionService.getRecentTrades(Number.isFinite(n) ? n : 20);
  }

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

  /** Whether Binance credentials are connected (never exposes them). */
  @Get('config')
  status() {
    return { configured: this.executionService.isLiveConfigured() };
  }

  @Post('place')
  async placeOrder(@Body() body: PlaceOrderRequest, @Req() req: RequestLike) {
    const result = await this.executionService.placeOrder(body, { ip: clientIp(req) });
    return { order: result.order, fill: result.fill ?? null };
  }

  /**
   * Buy on one exchange and sell on another in one action (market orders). Everything that can refuse it is checked
   * before either leg is sent; the answer says what filled and what, if anything, is left exposed.
   */
  @Post('pair')
  async placePair(@Body() body: Record<string, unknown>, @Req() req: RequestLike) {
    return this.executionService.placePair(body, { ip: clientIp(req) });
  }

  /** `?symbol=` is the market of the order (ETHUSDT); the open-orders list gives it with every row. */
  @Post('cancel/:id')
  async cancelOrder(
    @Param('id') id: string,
    @Req() req: RequestLike,
    @Query('exchange') exchange?: string,
    @Query('symbol') symbol?: string,
  ) {
    const result = await this.executionService.cancelOrder(id, { ip: clientIp(req) }, exchange, symbol);
    return { order: result ?? { id, status: 'not_found' } };
  }
}
