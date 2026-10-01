import { Controller, Get, Post, Delete, Body, Param } from '@nestjs/common';
import type { PlaceOrderRequest, Order, TradeReport, SessionStats } from '@arb-monitor/shared-types';
import { ExecutionService } from '../execution/execution.service';
import { PnLCalculatorService } from '../pnl-calculator/pnl-calculator.service';

@Controller('trades')
export class TradesController {
  constructor(
    private readonly execution: ExecutionService,
    private readonly pnl: PnLCalculatorService,
  ) {}

  @Post('place')
  async placeOrder(@Body() req: PlaceOrderRequest): Promise<Order> {
    const { order } = await this.execution.placeOrder(req);
    return order;
  }

  @Post('cancel/:orderId')
  async cancelOrder(@Param('orderId') orderId: string): Promise<Order | null> {
    return this.execution.cancelOrder(orderId);
  }

  @Get('orders')
  async getOrders(): Promise<Order[]> {
    return this.execution.getOpenOrders();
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
  getStats(): SessionStats {
    const history = this.pnl.getHistory();
    const totalPnl = history.reduce((s, e) => s + e.netPnl, 0);
    const fills = this.execution.getAllFills();
    return {
      startedAt: history.length > 0 ? history[0].timestamp : new Date().toISOString(),
      ordersPlaced: fills.length,
      ordersFilled: history.length,
      ordersCancelled: 0,
      ordersFailed: 0,
      openPositions: 0,
      pnl: totalPnl,
      dailyPnl: totalPnl,
      startingBalance: 100_000,
    };
  }
}
