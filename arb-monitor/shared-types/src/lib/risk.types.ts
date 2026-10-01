export interface RiskConfig {
  maxOrderSize: number;
  maxPositionSize: number;
  maxDailyLossPct: number;
  minNetProfitPct: number;
  maxOpenPositions: number;
  maxTotalExposure: number;
}
