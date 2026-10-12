import type { ExchangeType, ExecutionResult, Order } from '@arb-monitor/shared-types';

/** Whether a failed order may still exist at the exchange. */
export type OutcomeClass = 'definitive' | 'unconfirmed';

/** What a verified API key may do, as far as we can tell. */
export interface KeyPermissions {
  spotTrading: boolean;
  withdrawalsEnabled: boolean;
  /** True when the exchange gives us no way to see withdrawal permission: the connection warns that it cannot be checked. */
  withdrawalsUnknown?: boolean;
  ipRestricted: boolean;
  /** Things the owner should know about this connection (for example an account type that is not opened). */
  notes?: string[];
}

/** Decrypted exchange credentials. `passphrase` is only used by OKX and KuCoin. */
export interface VenueCredentials {
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
}

/**
 * What ExecutionService needs from an exchange. One implementation per venue; Binance's is
 * BinanceExecutionStrategy. Credentials are loaded into the venue by CredentialsService.
 */
export interface ExchangeVenue {
  readonly id: ExchangeType;
  /** Display name used in messages, for example "Binance". */
  readonly label: string;
  readonly isConfigured: boolean;
  configureCredentials(credentials: VenueCredentials): void;
  clearCredentials(): void;
  /** Read-only check of a key before it is stored. Never trades. Binance validates through ExchangeKeyValidator instead. */
  validateKey?(credentials: VenueCredentials): Promise<KeyPermissions>;
  execute(order: Order): Promise<ExecutionResult>;
  /** `symbol` (the app's form, ETHUSDT) says which market the order is in; omitted means the adapter's default symbol. */
  cancel(orderId: string, symbol?: string): Promise<Order | null>;
  getOrder(orderId: string, symbol?: string): Promise<Order | null>;
  /** `symbols` are the markets to list (at most 20); omitted or empty means the adapter's default symbol only. */
  getOpenOrders(exchange?: ExchangeType, symbols?: string[]): Promise<Order[]>;
  /** Live free and locked balances, non-empty assets only. */
  getAccountBalance?(): Promise<Array<{ asset: string; free: number; locked: number }>>;
  /** Decides whether a thrown error means the order was definitely refused or may still exist. */
  classifyError(err: unknown): OutcomeClass;
}

/** The order was refused before anything was sent to the exchange (for example below its minimum size). */
export class OrderNotSentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderNotSentError';
  }
}

/**
 * An HTTP 4xx from the exchange is a definitive refusal (the order was not accepted). Anything else
 * (timeout, 5xx, dropped connection) is unconfirmed: the order may exist, so it still counts toward
 * the daily limit and the user is told to check the exchange before retrying.
 */
export function classifyHttpError(message: string): OutcomeClass {
  return /HTTP 4\d\d/.test(message) ? 'definitive' : 'unconfirmed';
}

/** The shared rule for the REST adapters: nothing sent is definitive, otherwise by HTTP status. */
export function classifyVenueError(err: unknown): OutcomeClass {
  if (err instanceof OrderNotSentError) return 'definitive';
  return classifyHttpError(String((err as Error)?.message ?? err));
}

export type KeyCheckCode = 'key_rejected' | 'exchange_unreachable';

/**
 * A key could not be checked at all before it was stored: the exchange rejected it (wrong key, secret, passphrase or
 * address) or could not be reached. What a working key is allowed to do is never a refusal, only a warning. The message
 * never contains the key or secret.
 */
export class KeyCheckError extends Error {
  constructor(
    readonly code: KeyCheckCode,
    message: string,
  ) {
    super(message);
    this.name = 'KeyCheckError';
  }
}
