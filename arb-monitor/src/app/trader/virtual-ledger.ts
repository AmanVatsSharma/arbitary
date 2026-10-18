import type { ExchangeType } from '@arb-monitor/shared-types';

/**
 * What a dry run's simulated fills have done to the accounts since it was switched on, kept next to the real balances.
 * A simulated buy spends USDT and adds coins on one exchange, a simulated sell does the opposite on the other, so a
 * dry run runs out of USDT or coins exactly where live would, instead of re-trading the same stock for ever. Not
 * persisted: it starts empty every time the trader is armed.
 */
export class VirtualLedger {
  private readonly delta = new Map<string, number>();

  private key(exchange: ExchangeType, asset: string): string {
    return `${exchange}|${asset}`;
  }

  reset(): void {
    this.delta.clear();
  }

  adjust(exchange: ExchangeType, asset: string, amount: number): void {
    const k = this.key(exchange, asset);
    this.delta.set(k, (this.delta.get(k) ?? 0) + amount);
  }

  /** The real free amount plus what the simulation has done to it; never below zero (the simulator never overdraws a real account). */
  free(exchange: ExchangeType, asset: string, realFree: number): number {
    return Math.max(0, realFree + (this.delta.get(this.key(exchange, asset)) ?? 0));
  }
}
