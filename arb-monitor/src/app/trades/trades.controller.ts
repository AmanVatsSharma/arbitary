import { Controller, Get, Post, Body, Param, Query, Req } from '@nestjs/common';
import type { PlaceOrderRequest, Order, TradeReport, SessionStats } from '@arb-monitor/shared-types';
import { DatabaseService } from '../database/database.service';
import { dailyWindowStart } from '../execution/daily-window';
import { ExecutionService } from '../execution/execution.service';
import { PnLCalculatorService } from '../pnl-calculator/pnl-calculator.service';
import { buildSessionStats } from '../reporting/session-stats';
import { clientIp, RequestLike } from '../settings/client-ip';

@Controller('trades')
export class TradesController {
  constructor(
    private readonly execution: ExecutionService,
    private readonly pnl: PnLCalculatorService,
    private readonly db: DatabaseService,
  ) {}

  @Post('place')
  async placeOrder(@Body() req: PlaceOrderRequest, @Req() http: RequestLike): Promise<Order> {
    const { order } = await this.execution.placeOrder(req, { ip: clientIp(http) });
    return order;
  }

  @Post('cancel/:orderId')
  async cancelOrder(
    @Param('orderId') orderId: string,
    @Req() http: RequestLike,
    @Query('exchange') exchange?: string,
    @Query('symbol') symbol?: string,
  ): Promise<Order | null> {
    return this.execution.cancelOrder(orderId, { ip: clientIp(http) }, exchange, symbol);
  }

  /** Open orders of one exchange (?exchange=okx; Binance by default). */
  @Get('orders')
  async getOrders(@Query('exchange') exchange?: string): Promise<Order[]> {
    return this.execution.getOpenOrders(exchange);
  }

  /** Returns actual fill history from the execution layer. */
  @Get('fills')
  getFills() {
    return this.execution.getAllFills();
  }

  @Get('reports')
  getReport(): TradeReport {
    const history = this.pnl.getHistory();
    const wins = history.filter(e => e.profitable);
    const losses = history.filter(e => !e.profitable);
    const totalPnl = history.reduce((s, e) => s + e.netPnl, 0);
    const winValues = wins.map(w => w.netPnl);
    const lossValues = losses.map(l => l.netPnl);
    return {
      totalTrades: history.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRate: history.length > 0 ? (wins.length / history.length) * 100 : 0,
      totalPnl,
      avgWin: winValues.length > 0 ? winValues.reduce((s, v) => s + v, 0) / winValues.length : 0,
      avgLoss: lossValues.length > 0 ? lossValues.reduce((s, v) => s + v, 0) / lossValues.length : 0,
      profitFactor: lossValues.length > 0 ? Math.abs(winValues.reduce((s, v) => s + v, 0) / lossValues.reduce((s, v) => s + v, 0)) : 0,
      bestTrade: winValues.length > 0 ? Math.max(...winValues) : 0,
      worstTrade: lossValues.length > 0 ? Math.min(...lossValues) : 0,
      byRoute: [],
      byExchange: [],
      tradePnlValues: history.map(e => e.netPnl),
    };
  }

  @Get('stats')
  async getStats(): Promise<SessionStats> {
    const counts = await this.db.orderStatusCounts();
    return buildSessionStats(counts, this.pnl.getHistory(), dailyWindowStart(new Date()));
  }
}
