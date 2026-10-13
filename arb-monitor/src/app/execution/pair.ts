import type { ExchangeType, PairExposure, PairLeg, PairOutcome, PairPolicy, PairRequest } from '@arb-monitor/shared-types';
import { VENUE_LABEL } from '../microstructure/tick';

export type PairRequestErrorCode =
  | 'pair_same_exchange'
  | 'pair_policy_invalid'
  | 'exchange_not_supported'
  | 'symbol_required'
  | 'symbol_invalid'
  | 'symbol_unsupported'
  | 'size_invalid';

export class PairRequestError extends Error {
  constructor(
    readonly code: PairRequestErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PairRequestError';
  }
}

const EXCHANGES: readonly ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc', 'bitget'];
const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;
/** Same rule as single orders on OKX and KuCoin; both exchanges of a pair may be any of the four, so pairs are USDT-quoted. */
const USDT_QUOTED_RE = /^[A-Z0-9]{2,15}USDT$/;
const POLICIES: readonly PairPolicy[] = ['show', 'auto_close', 'sequential'];

export type ParsedPairRequest = Required<PairRequest>;

/** Validates an untrusted two-leg request. Both legs use the one symbol and size; the two exchanges must differ. */
export function parsePairRequest(input: Record<string, unknown>): ParsedPairRequest {
  const exchangeOf = (v: unknown): ExchangeType => {
    if (typeof v !== 'string' || !EXCHANGES.includes(v as ExchangeType)) {
      throw new PairRequestError('exchange_not_supported', 'Both buyExchange and sellExchange must be one of binance, okx, kucoin or mexc.');
    }
    return v as ExchangeType;
  };
  const buyExchange = exchangeOf(input.buyExchange);
  const sellExchange = exchangeOf(input.sellExchange);
  if (buyExchange === sellExchange) {
    throw new PairRequestError('pair_same_exchange', 'Buy and sell on two different exchanges. Both legs on one exchange cannot be an arbitrage.');
  }
  if (typeof input.symbol !== 'string' || input.symbol.length === 0) {
    throw new PairRequestError('symbol_required', 'A symbol such as BTCUSDT is required.');
  }
  if (!SYMBOL_RE.test(input.symbol)) {
    throw new PairRequestError('symbol_invalid', `"${input.symbol}" is not a valid symbol (example: BTCUSDT).`);
  }
  if (!USDT_QUOTED_RE.test(input.symbol)) {
    throw new PairRequestError('symbol_unsupported', 'Two-leg orders support symbols quoted in USDT, for example BTCUSDT.');
  }
  if (typeof input.size !== 'number' || !Number.isFinite(input.size) || input.size <= 0) {
    throw new PairRequestError('size_invalid', 'Size must be a positive number.');
  }
  const policy = input.ifOneLegFails === undefined ? 'show' : input.ifOneLegFails;
  if (!POLICIES.includes(policy as PairPolicy)) {
    throw new PairRequestError('pair_policy_invalid', 'ifOneLegFails must be "show", "auto_close" or "sequential".');
  }
  const firstLeg = input.firstLeg === undefined ? 'buy' : input.firstLeg;
  if (firstLeg !== 'buy' && firstLeg !== 'sell') {
    throw new PairRequestError('pair_policy_invalid', 'firstLeg must be "buy" or "sell".');
  }
  const accept = input.acceptNegativeEdge === undefined ? false : input.acceptNegativeEdge;
  if (typeof accept !== 'boolean') {
    throw new PairRequestError('pair_policy_invalid', 'acceptNegativeEdge must be true or false.');
  }
  return {
    symbol: input.symbol,
    size: input.size,
    buyExchange,
    sellExchange,
    ifOneLegFails: policy as PairPolicy,
    firstLeg,
    acceptNegativeEdge: accept,
  };
}

/** The price gap between buying on one exchange and selling on another, before and after both taker fees. */
export function expectedEdge(
  buyAsk: number,
  sellBid: number,
  feeBuyBps: number,
  feeSellBps: number,
): { grossBps: number | null; netBps: number | null } {
  if (!(Number.isFinite(buyAsk) && buyAsk > 0 && Number.isFinite(sellBid) && sellBid > 0)) return { grossBps: null, netBps: null };
  const grossBps = ((sellBid - buyAsk) / buyAsk) * 1e4;
  return { grossBps, netBps: grossBps - feeBuyBps - feeSellBps };
}

const EPS = 1e-9;
const baseOf = (symbol: string) => symbol.replace(/USDT$/, '');
const fmtSize = (n: number) => String(Number(n.toFixed(8)));

/**
 * What the two legs add up to. A leg that is unconfirmed or still open makes the leftover unknown, so the
 * exposure is "uncertain" and no closing order is offered: the owner must look at the exchange first.
 */
export function summarisePair(
  symbol: string,
  buy: PairLeg,
  sell: PairLeg,
): { outcome: PairOutcome; exposure?: PairExposure } {
  const base = baseOf(symbol);
  const unknown = (l: PairLeg) => l.state === 'unconfirmed' || l.state === 'open';
  if (unknown(buy) || unknown(sell)) {
    return {
      outcome: 'exposed',
      exposure: {
        uncertain: true,
        description: `A leg's result is not confirmed (${unknown(buy) ? `buy on ${VENUE_LABEL[buy.exchange]}` : ''}${unknown(buy) && unknown(sell) ? ' and ' : ''}${unknown(sell) ? `sell on ${VENUE_LABEL[sell.exchange]}` : ''}). Check your open orders and trade history on the exchange before doing anything else; no closing order is offered until you know what filled.`,
      },
    };
  }
  const bought = buy.filledSize;
  const sold = sell.filledSize;
  if (bought <= EPS && sold <= EPS) return { outcome: 'none' };
  const net = bought - sold;
  if (Math.abs(net) <= EPS) return { outcome: 'filled_both' };
  if (net > 0) {
    return {
      outcome: 'exposed',
      exposure: {
        uncertain: false,
        description: `You bought ${fmtSize(bought)} ${base} on ${VENUE_LABEL[buy.exchange]} but sold only ${fmtSize(sold)} on ${VENUE_LABEL[sell.exchange]}: you hold ${fmtSize(net)} ${base} more than you meant to, and its price can still move.`,
        close: { exchange: buy.exchange, side: 'sell', size: net },
      },
    };
  }
  return {
    outcome: 'exposed',
    exposure: {
      uncertain: false,
      description: `You sold ${fmtSize(sold)} ${base} on ${VENUE_LABEL[sell.exchange]} but bought only ${fmtSize(bought)} on ${VENUE_LABEL[buy.exchange]}: you hold ${fmtSize(-net)} ${base} less than you meant to, and its price can still move.`,
      close: { exchange: sell.exchange, side: 'buy', size: -net },
    },
  };
}
