import { Injectable } from '@nestjs/common';
import type { RiskLimits, RiskCheckResult, Order, Position, TradeReport, RouteReport, ExchangeReport } from '@arb/shared-types';

export const DEFAULT_RISK_LIMITS: RiskLimits = {
  maxOrderSize: 0.05,
  maxPositionSize: 0.1,
  maxDailyLossPct: 2.0,
  minNetProfitPct: 0.05,
  maxOpenPositions: 5,
  maxTotalExposure: 0.5,
};

@Injectable()
export class RiskService {
  private limits: RiskLimits = { ...DEFAULT_RISK_LIMITS };

  configure(limits: Partial<RiskLimits>) {
    this.limits = { ...this.limits, ...limits };
    return this.limits;
  }

  getLimits(): RiskLimits {
    return { ...this.limits };
  }

  checkNewOrder(order: Order, openPositions: Position[]): RiskCheckResult {
    const violations: string[] = [];
    const exposure = openPositions.reduce((s, p) => s + p.size * p.currentPrice, 0);
    if (order.size > this.limits.maxOrderSize) {
      violations.push(`Order size ${order.size} exceeds max ${this.limits.maxOrderSize}`);
    }
    if (openPositions.length >= this.limits.maxOpenPositions) {
      violations.push(`Open position limit reached: ${openPositions.length}/${this.limits.maxOpenPositions}`);
    }
    const newExposure = exposure + order.size * (order.price ?? 60_000);
    if (newExposure > this.limits.maxTotalExposure * 50_000) {
      violations.push(`Total exposure would exceed max ${this.limits.maxTotalExposure * 100}% of balance`);
    }
    return { passed: violations.length === 0, violations };
  }

  evaluateReport(report: TradeReport): RiskCheckResult {
    const violations: string[] = [];
    const realizedLoss = report.losingTrades * report.avgLoss;
    const maxLoss = report.totalPnl * (this.limits.maxDailyLossPct / 100);
    if (realizedLoss < -maxLoss && maxLoss > 0) {
      violations.push(`Daily loss ${realizedLoss.toFixed(2)} exceeds threshold ${maxLoss.toFixed(2)}`);
    }
    if (report.profitFactor < 1) {
      violations.push(`Profit factor ${report.profitFactor.toFixed(2)} < 1 — strategy is unprofitable`);
    }
    return { passed: violations.length === 0, violations };
  }

  buildRouteReport(byRoute: RouteReport[]): RouteReport[] {
    return byRoute.map((r) => ({
      ...r,
      avgNetPct: round4(r.avgNetPct),
      maxNetPct: round4(r.maxNetPct),
    }));
  }

  buildExchangeReport(byExchange: ExchangeReport[]): ExchangeReport[] {
    return byExchange.map((e) => ({
      ...e,
      avgSlippage: round4(e.avgSlippage),
    }));
  }
}

function round4(n: number): number { return Math.round(n * 10_000) / 10_000; }
