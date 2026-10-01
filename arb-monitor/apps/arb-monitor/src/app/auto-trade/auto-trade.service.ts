import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import type { ExchangeType, Order, ExecutionResult, ArbOpportunity, RiskLimits } from '@arb/shared-types';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ExecutionService } from './execution.service';
import { RiskService } from '../risk/risk.service';
import { ArbitrageService } from '../arbitrage/arbitrage.service';

export interface AutoTraderConfig {
  enabled: boolean;
  tradeIntervalMs: number;
  tradeSize: number;
  exchanges: ExchangeType[];
  paperMode: boolean;
}

const DEFAULT_CONFIG: AutoTraderConfig = {
  enabled: false,
  tradeIntervalMs: 30_000,
  tradeSize: 0.001,
  exchanges: ['binance', 'okx'],
  paperMode: true,
};

@Injectable()
export class AutoTraderService implements OnModuleInit, OnModuleDestroy {
  private config: AutoTraderConfig = { ...DEFAULT_CONFIG };
  private ticker: NodeJS.Timeout | null = null;
  private lastOpportunities: ArbOpportunity[] = [];

  constructor(
    private readonly executionService: ExecutionService,
    private readonly riskService: RiskService,
    private readonly arbitrageService: ArbitrageService,
    private readonly eventEmitter: EventEmitter2,
  ) {
    this.eventEmitter.on('arbitrage.detected', (opp: ArbOpportunity) => {
      if (!this.config.enabled) return;
      this.lastOpportunities.push(opp);
      this.lastOpportunities = this.lastOpportunities.slice(-20);
    });
  }

  onModuleInit() {
    if (this.config.enabled) this.start();
  }

  onModuleDestroy() {
    this.stop();
  }

  updateConfig(patch: Partial<AutoTraderConfig>) {
    this.config = { ...this.config, ...patch };
    if (this.config.enabled && !this.ticker) this.start();
    if (!this.config.enabled && this.ticker) this.stop();
    return this.getConfig();
  }

  getConfig(): AutoTraderConfig {
    return { ...this.config };
  }

  start() {
    if (this.ticker) return;
    this.config.enabled = true;
    this.ticker = setInterval(() => this.tick(), this.config.tradeIntervalMs);
  }

  stop() {
    this.config.enabled = false;
    if (this.ticker) { clearInterval(this.ticker); this.ticker = null; }
  }

  getLastOpportunities(): ArbOpportunity[] {
    return [...this.lastOpportunities];
  }

  private async tick() {
    if (!this.config.enabled) return;
    const opportunities = this.arbitrageService.getOpportunities();
    const best = opportunities[0];
    if (!best) return;
    const limits = this.riskService.getLimits() as RiskLimits;
    if (best.netPct < limits.minNetProfitPct) return;
    const order: Order = {
      id: `auto-${Date.now()}`,
      exchange: best.buyExchange,
      side: 'buy',
      type: 'market',
      size: this.config.tradeSize,
      status: 'pending',
      requestedSize: this.config.tradeSize,
      filledSize: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      fills: [],
    };
    if (!this.config.paperMode) {
      await this.executionService.execute(order);
    } else {
      this.eventEmitter.emit('order.filled', { ...order, status: 'filled', filledSize: this.config.tradeSize, fills: [{ id: `fill-${Date.now()}`, orderId: order.id, exchange: order.exchange, side: order.side, price: best.buyPrice, size: this.config.tradeSize, fee: this.config.tradeSize * 0.001, feeAsset: 'USDT', timestamp: new Date().toISOString() }] });
    }
  }
}
