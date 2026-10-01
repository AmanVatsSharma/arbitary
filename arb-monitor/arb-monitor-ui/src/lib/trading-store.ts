import { useSyncExternalStore } from 'react';

export interface OrderRequest {
  id: string;
  exchange: string;
  pair: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  quantity: number;
  limitPrice?: number;
  takerFeeBps: number;
  latencyMs: number;
  placedAt: number;
  status: 'pending' | 'submitted' | 'partially_filled' | 'filled' | 'cancelled' | 'failed';
  netPct: number;
  pnl: number;
  filledQty: number;
  avgFillPrice: number;
  filledAt: number | null;
  error?: string;
  route?: string;
}

export interface TradeResult {
  id: string;
  requestId: string;
  exchange: string;
  status: 'pending' | 'filled' | 'partial' | 'failed' | 'cancelled';
  filledQty: number;
  avgPrice: number;
  fee: number;
  pnl: number;
  netPct: number;
  placedAt: number;
  filledAt: number | null;
  latencyMs: number;
  error?: string;
}

export interface PnLSummary {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  grossPnl: number;
  netPnl: number;
  avgWin: number;
  avgLoss: number;
  maxDrawdownPct: number;
  totalFees: number;
  sessionStart: number;
}

export interface AutoTradeParams {
  enabled: boolean;
  minNetPct: number;
  maxOrderSizeUsd: number;
  maxPositionPct: number;
  dailyLossLimitUsd: number;
  stopLossPct: number;
  takeProfitPct: number;
  maxOpenPositions: number;
  autoCancelMs: number;
  cooldownMs: number;
}

export interface RiskSnapshot {
  positionUsed: number;
  dailyLossUsed: number;
  orderRateUsed: number;
  exposureUsed: number;
  healthy: boolean;
}

export interface Toast {
  id: string;
  kind: 'success' | 'error' | 'warn' | 'info';
  message: string;
  ts: number;
}

export interface TradingState {
  orders: OrderRequest[];
  trades: TradeResult[];
  pnlSummary: PnLSummary;
  sessionStats: { trades: number; wins: number; losses: number; grossPnl: number; netPnl: number } | null;
  tradeReport: { rows: Array<{ id: string; exchange: string; side: string; qty: number; price: number; netPct: number; pnl: number; ts: number }>; start: number; end: number };
  spreadReport: { maxNetPct: number; avgNetPct: number; positiveCount: number; totalRoutes: number; sampleCount: number };
  isPlacing: boolean;
  cancelTarget: string | null;
  toast: Toast | null;
  autoTrade: AutoTradeParams;
  risk: RiskSnapshot;
}

const INITIAL_STATE: TradingState = {
  orders: [],
  trades: [],
  pnlSummary: {
    totalTrades: 0,
    wins: 0,
    losses: 0,
    winRate: 0,
    grossPnl: 0,
    netPnl: 0,
    avgWin: 0,
    avgLoss: 0,
    maxDrawdownPct: 0,
    totalFees: 0,
    sessionStart: Date.now(),
  },
  sessionStats: null,
  tradeReport: { rows: [], start: 0, end: 0 },
  spreadReport: { maxNetPct: 0, avgNetPct: 0, positiveCount: 0, totalRoutes: 0, sampleCount: 0 },
  isPlacing: false,
  cancelTarget: null,
  toast: null,
  autoTrade: {
    enabled: false,
    minNetPct: 0.15,
    maxOrderSizeUsd: 500,
    maxPositionPct: 0.3,
    dailyLossLimitUsd: 1000,
    stopLossPct: 0.5,
    takeProfitPct: 1.0,
    maxOpenPositions: 5,
    autoCancelMs: 3000,
    cooldownMs: 2000,
  },
  risk: {
    positionUsed: 0,
    dailyLossUsed: 0,
    orderRateUsed: 0,
    exposureUsed: 0,
    healthy: true,
  },
};

class TradingStore {
  private state: TradingState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private notifyScheduled = false;

  getState = (): TradingState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private scheduleNotify(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    setTimeout(() => {
      this.notifyScheduled = false;
      for (const listener of this.listeners) listener();
    }, 16);
  }

  setPlacing(v: boolean): void {
    this.state = { ...this.state, isPlacing: v };
    this.scheduleNotify();
  }

  setCancelTarget(id: string | null): void {
    this.state = { ...this.state, cancelTarget: id };
    this.scheduleNotify();
  }

  setToast(t: Toast | null): void {
    this.state = { ...this.state, toast: t };
    this.scheduleNotify();
  }

  setAutoTrade(patch: Partial<AutoTradeParams>): void {
    this.state = {
      ...this.state,
      autoTrade: { ...this.state.autoTrade, ...patch },
    };
    this.scheduleNotify();
  }

  setRisk(risk: Partial<RiskSnapshot>): void {
    this.state = {
      ...this.state,
      risk: { ...this.state.risk, ...risk },
    };
    this.scheduleNotify();
  }

  pushOrder(order: OrderRequest): void {
    this.state = { ...this.state, orders: [order, ...this.state.orders].slice(0, 50) };
    this.scheduleNotify();
  }

  updateOrder(id: string, patch: Partial<OrderRequest>): void {
    this.state = {
      ...this.state,
      orders: this.state.orders.map((o) => (o.id === id ? { ...o, ...patch } : o)),
    };
    this.scheduleNotify();
  }

  pushTrade(trade: TradeResult): void {
    const trades = [trade, ...this.state.trades].slice(0, 200);
    const pnl = trade.pnl;
    const wins = this.state.pnlSummary.wins + (pnl > 0 ? 1 : 0);
    const losses = this.state.pnlSummary.losses + (pnl <= 0 ? 1 : 0);
    const gross = this.state.pnlSummary.grossPnl + pnl;
    const fees = this.state.pnlSummary.totalFees + trade.fee;
    const net = gross - fees;
    this.state = {
      ...this.state,
      trades,
      pnlSummary: {
        ...this.state.pnlSummary,
        totalTrades: this.state.pnlSummary.totalTrades + 1,
        wins,
        losses,
        winRate: wins / (wins + losses) || 0,
        grossPnl: gross,
        netPnl: net,
        avgWin: wins > 0 ? (this.state.pnlSummary.avgWin * (wins - 1) + Math.max(0, pnl)) / wins : 0,
        avgLoss: losses > 0 ? (this.state.pnlSummary.avgLoss * (losses - 1) + Math.min(0, pnl)) / losses : 0,
        maxDrawdownPct: Math.min(this.state.pnlSummary.maxDrawdownPct, (net / (this.state.pnlSummary.grossPnl || 1)) * 100),
        totalFees: fees,
      },
    };
    this.scheduleNotify();
  }

  setSessionStats(stats: TradingState['sessionStats']): void {
    this.state = { ...this.state, sessionStats: stats };
    this.scheduleNotify();
  }

  setTradeReport(report: TradingState['tradeReport']): void {
    this.state = { ...this.state, tradeReport: report };
    this.scheduleNotify();
  }

  setSpreadReport(report: TradingState['spreadReport']): void {
    this.state = { ...this.state, spreadReport: report };
    this.scheduleNotify();
  }

  reset(): void {
    this.state = { ...INITIAL_STATE, autoTrade: this.state.autoTrade };
    this.scheduleNotify();
  }
}

export const tradingStore = new TradingStore();

export function useTradingState<T>(selector: (s: TradingState) => T): T {
  return useSyncExternalStore(
    tradingStore.subscribe,
    () => selector(tradingStore.getState()),
    () => selector(INITIAL_STATE),
  );
}
