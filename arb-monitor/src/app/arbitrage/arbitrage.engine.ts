import { Injectable } from '@nestjs/common';
import type { ArbOpportunity, ExchangeType, BinanceTicker } from '@arb-monitor/shared-types';

interface SpreadRecord {
  buyExchange: ExchangeType;
  sellExchange: ExchangeType;
  spread: number;
  spreadPct: number;
  timestamp: string;
  triggered: boolean;
}

@Injectable()
export class ArbitrageEngine {
  private readonly SPREAD_WINDOW_MS = 5_000;
  private readonly TICK_HISTORY_SIZE = 200;
  private readonly tickHistory = new Map<ExchangeType, BinanceTicker[]>();
  private readonly recentSpreads: SpreadRecord[] = [];
  private running = false;

  start() {
    if (this.running) return;
    this.running = true;
    this.loop();
  }

  stop() {
    this.running = false;
  }

  addTick(exchange: ExchangeType, tick: BinanceTicker) {
    const list = this.tickHistory.get(exchange) ?? [];
    list.push(tick);
    if (list.length > this.TICK_HISTORY_SIZE) list.shift();
    this.tickHistory.set(exchange, list);
  }

  async evaluate(exchanges: ExchangeType[], pairs: string[]): Promise<ArbOpportunity[]> {
    const opps: ArbOpportunity[] = [];

    for (const pair of pairs) {
      const prices = new Map<ExchangeType, { bestBid: number; bestAsk: number }>();

      for (const ex of exchanges) {
        const tick = this.latestTick(ex, pair);
        if (tick) prices.set(ex, tick);
      }

      if (prices.size < 2) continue;

      for (const [buyEx, bp] of prices) {
        for (const [sellEx, sp] of prices) {
          if (buyEx === sellEx) continue;
          const grossDiff = sp.bestBid - bp.bestAsk;
          const grossPct = (grossDiff / bp.bestAsk) * 100;
          const netDiff = grossDiff * 0.9985;
          const netPct = (netDiff / bp.bestAsk) * 100;
          this.recentSpreads.push({
            buyExchange: buyEx,
            sellExchange: sellEx,
            spread: grossDiff,
            spreadPct: grossPct,
            timestamp: new Date().toISOString(),
            triggered: netPct > 0.1,
          });
          if (this.recentSpreads.length > 500) this.recentSpreads.shift();
          if (netPct > 0.1) {
            opps.push({
              buyExchange: buyEx,
              sellExchange: sellEx,
              buyPrice: bp.bestAsk,
              sellPrice: sp.bestBid,
              grossDiff,
              grossPct,
              netDiff,
              netPct,
              worstLegAgeMs: 0,
            });
          }
        }
      }
    }

    return opps;
  }

  getRecentSpreads() {
    return this.recentSpreads.slice(-100);
  }

  private async loop() {
    while (this.running) {
      await new Promise(r => setTimeout(r, this.SPREAD_WINDOW_MS));
    }
  }

  private latestTick(exchange: ExchangeType, pair: string): { bestBid: number; bestAsk: number } | null {
    const list = this.tickHistory.get(exchange);
    if (!list?.length) return null;
    const filtered = list.filter(t => t.symbol === pair);
    if (!filtered.length) return null;
    const t = filtered[filtered.length - 1];
    return { bestBid: t.bidPrice, bestAsk: t.askPrice };
  }
}
