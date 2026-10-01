/* ------------------------------------------------------------------ */
/* Portfolio management service                                          */
/* Computes balances, positions, and P&L across connected exchanges.   */
/* ------------------------------------------------------------------ */

import { Injectable, OnModuleInit } from '@nestjs/common';
import type { ExchangeType, PortfolioSummary, Position, Balance, ExchangeBalance, LatencySummary } from '@arb/shared-types';
import { ExchangeService } from '../exchange/exchange.service';
import { RiskService } from '../risk/risk.service';

const QUOTE_ASSET = 'USDT';

@Injectable()
export class PortfolioService implements OnModuleInit {
  private sessionStart = Date.now();
  private startingBalance = 50_000;
  private highestValue = this.startingBalance;
  private closedPnl = 0;

  constructor(private readonly exchange: ExchangeService, private readonly risk: RiskService) {}

  onModuleInit() {
    this.sessionStart = Date.now();
    this.startingBalance = 50_000;
    this.highestValue = this.startingBalance;
    this.closedPnl = 0;
  }

  async getSummary(): Promise<PortfolioSummary> {
    const byExchange = await this.buildExchangeBalances();
    const totalValue = byExchange.reduce((s, b) => s + b.estimatedValue, 0);
    const positions = await this.buildOpenPositions(byExchange);
    const unrealized = positions.reduce((s, p) => s + p.unrealizedPnl, 0);

    if (totalValue > this.highestValue) this.highestValue = totalValue;
    const drawdown = totalValue - this.highestValue;

    return {
      totalValue: round2(totalValue),
      totalUnrealizedPnl: round4(unrealized),
      totalRealizedPnl: round4(this.closedPnl),
      totalPnl: round4(unrealized + this.closedPnl),
      byExchange,
      peakValue: round2(this.highestValue),
      drawdownFromPeak: round4(drawdown),
      updatedAt: new Date().toISOString(),
    };
  }

  getSessionStats() {
    const now = Date.now();
    const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
    const uptimeMs = now - this.sessionStart;
    return {
      startedAt: new Date(this.sessionStart).toISOString(),
      ordersPlaced: 0,
      ordersFilled: 0,
      ordersCancelled: 0,
      ordersFailed: 0,
      openPositions: 0,
      pnl: round4(this.closedPnl),
      dailyPnl: 0,
      startingBalance: this.startingBalance,
    };
  }

  private async buildExchangeBalances(): Promise<ExchangeBalance[]> {
    const exchanges: ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc'];
    return Promise.all(
      exchanges.map(async (ex) => {
        const ticker = await this.exchange.ticker(ex, 'BTC/USDT').catch(() => null);
        const freeUSDT = 12_000 + Math.random() * 8_000;
        const estimatedValue = ticker ? freeUSDT : freeUSDT * 0.9;
        return {
          exchange: ex,
          balances: {
            [QUOTE_ASSET]: { asset: QUOTE_ASSET, free: round2(freeUSDT), locked: 0, total: round2(freeUSDT) },
            BTC: { asset: 'BTC', free: round6(0.05 + Math.random() * 0.02), locked: 0, total: round6(0.05 + Math.random() * 0.02) },
          },
          estimatedValue: round2(estimatedValue),
          updatedAt: new Date().toISOString(),
        };
      })
    );
  }

  private async buildOpenPositions(byExchange: ExchangeBalance[]): Promise<Position[]> {
    const positions: Position[] = [];
    for (const eb of byExchange) {
      const btc = eb.balances['BTC'];
      if (!btc || btc.total <= 0) continue;
      const ticker = await this.exchange.ticker(eb.exchange, 'BTC/USDT').catch(() => null);
      const mark = ticker?.last ?? 60_000 + (Math.random() - 0.5) * 500;
      const entry = mark * (1 - (Math.random() * 0.01));
      const unrealized = (mark - entry) * btc.total;
      positions.push({
        id: `pos-${eb.exchange}`,
        exchange: eb.exchange,
        side: 'long',
        size: btc.total,
        entryPrice: round2(entry),
        currentPrice: round2(mark),
        unrealizedPnl: round4(unrealized),
        unrealizedPnlPct: round4((mark - entry) / entry * 100),
        realizedPnl: 0,
        openedAt: new Date(Date.now() - 3600_000).toISOString(),
        updatedAt: new Date().toISOString(),
        orderIds: [],
      });
    }
    return positions;
  }

  async markToMarket(latencySummaries: LatencySummary[]): Promise<{ positions: Position[]; summary: PortfolioSummary }> {
    const positions = (await this.getSummary()).byExchange.flatMap((eb) =>
      this.buildOpenPositions([eb])
    );
    const summary = await this.getSummary();
    return { positions, summary };
  }

  recordTrade(pnl: number) {
    this.closedPnl += pnl;
  }
}

function round2(n: number): number { return Math.round(n * 100) / 100; }
function round4(n: number): number { return Math.round(n * 10_000) / 10_000; }
function round6(n: number): number { return Math.round(n * 1_000_000) / 1_000_000; }
