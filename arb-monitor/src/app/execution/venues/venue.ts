import type { ExchangeType, ExecutionResult, Order } from '@arb-monitor/shared-types';

/** Whether a failed order may still exist at the exchange. */
export type OutcomeClass = 'definitive' | 'unconfirmed';

/**
 * What ExecutionService needs from an exchange. One implementation per venue; Binance's is
 * BinanceExecutionStrategy. Credentials are loaded into the venue by CredentialsService.
 */
export interface ExchangeVenue {
  readonly id: ExchangeType;
  /** Display name used in messages, for example "Binance". */
  readonly label: string;
  readonly isConfigured: boolean;
  execute(order: Order): Promise<ExecutionResult>;
  cancel(orderId: string): Promise<Order | null>;
  getOrder(orderId: string): Promise<Order | null>;
  getOpenOrders(exchange?: ExchangeType): Promise<Order[]>;
  /** Decides whether a thrown error means the order was definitely refused or may still exist. */
  classifyError(err: unknown): OutcomeClass;
}

/**
 * An HTTP 4xx from the exchange is a definitive refusal (the order was not accepted). Anything else
 * (timeout, 5xx, dropped connection) is unconfirmed: the order may exist, so it still counts toward
 * the daily limit and the user is told to check the exchange before retrying.
 */
export function classifyHttpError(message: string): OutcomeClass {
  return /HTTP 4\d\d/.test(message) ? 'definitive' : 'unconfirmed';
}
