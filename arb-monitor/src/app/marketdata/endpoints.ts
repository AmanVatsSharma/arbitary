import type { ChartCandle, ChartInterval, DepthLevel, ExchangeType, PublicTrade } from '@arb-monitor/shared-types';
import {
  parseBitgetCandles,
  parseBitgetDepth,
  parseBitgetTrades,
  parseBinanceCandles,
  parseBinanceDepth,
  parseBinanceTrades,
  parseKucoinCandles,
  parseKucoinDepth,
  parseKucoinTrades,
  parseMexcCandles,
  parseMexcDepth,
  parseMexcTrades,
  parseOkxCandles,
  parseOkxDepth,
  parseOkxTrades,
} from './parsers';

/*
 * The public market-data endpoints of the five exchanges, and how each one spells a timeframe. Binance, MEXC and KuCoin
 * were captured live on 2026-10-10 (MEXC rejects "1h" and "1w": it wants "60m" and "1W"); OKX's come from its
 * documented API only and are unverified. Bitget's were captured live on 2026-10-13 (it wants "1min", "1h", "1Dutc"
 * and "1Wutc"; plain "1day" and "1week" open at 16:00 UTC, so the UTC forms are used).
 */

export const EXCHANGE_LABEL: Record<ExchangeType, string> = { binance: 'Binance', okx: 'OKX', kucoin: 'KuCoin', mexc: 'MEXC', bitget: 'Bitget' };

export const INTERVAL_MS: Record<ChartInterval, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};

/** The most candles one upstream call returns (OKX's newer endpoint gives 300, its history endpoint 100). */
export const MAX_CANDLES_PER_CALL: Record<ExchangeType, number> = { binance: 1000, mexc: 500, kucoin: 1500, okx: 300, bitget: 1000 };
const OKX_HISTORY_PER_CALL = 100;

const MEXC_INTERVAL: Record<ChartInterval, string> = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '60m', '4h': '4h', '1d': '1d', '1w': '1W' };
const KUCOIN_TYPE: Record<ChartInterval, string> = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1hour', '4h': '4hour', '1d': '1day', '1w': '1week' };
/** UTC days and weeks, so a daily candle opens at the same instant on every exchange. */
const OKX_BAR: Record<ChartInterval, string> = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1H', '4h': '4H', '1d': '1Dutc', '1w': '1Wutc' };

const BITGET_GRANULARITY: Record<ChartInterval, string> = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1Dutc', '1w': '1Wutc' };

const BASE: Record<ExchangeType, string> = {
  binance: 'https://api.binance.com',
  mexc: 'https://api.mexc.com',
  kucoin: 'https://api.kucoin.com',
  okx: 'https://www.okx.com',
  bitget: 'https://api.bitget.com',
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.floor(n)));

/** BTCUSDT stays as is for Binance and MEXC and becomes BTC-USDT for KuCoin and OKX; null when it cannot be written. */
export function venueSymbol(exchange: ExchangeType, symbol: string): string | null {
  if (!/^[A-Z0-9]{2,15}USDT$/.test(symbol)) return null;
  return exchange === 'kucoin' || exchange === 'okx' ? `${symbol.slice(0, -4)}-USDT` : symbol;
}

function need(exchange: ExchangeType, symbol: string): string {
  const s = venueSymbol(exchange, symbol);
  if (s === null) throw new Error(`${EXCHANGE_LABEL[exchange]} cannot trade the symbol "${symbol}"`);
  return s;
}

/**
 * The URL for the latest `limit` candles, or for the ones before `before` (the open time, in ms, of the oldest candle
 * already held). `now` is only used by KuCoin, whose endpoint takes a time window instead of a count.
 */
export function candlesUrl(
  exchange: ExchangeType,
  symbol: string,
  interval: ChartInterval,
  limit: number,
  before: number | undefined,
  now: number,
): string {
  const s = need(exchange, symbol);
  const n = clamp(limit, 1, MAX_CANDLES_PER_CALL[exchange]);
  switch (exchange) {
    case 'binance':
      return `${BASE.binance}/api/v3/klines?symbol=${s}&interval=${interval}&limit=${n}${before !== undefined ? `&endTime=${before - 1}` : ''}`;
    case 'mexc':
      return `${BASE.mexc}/api/v3/klines?symbol=${s}&interval=${MEXC_INTERVAL[interval]}&limit=${n}${before !== undefined ? `&endTime=${before - 1}` : ''}`;
    case 'kucoin': {
      const endAt = Math.floor(((before !== undefined ? before - 1 : now)) / 1000);
      const startAt = endAt - n * (INTERVAL_MS[interval] / 1000);
      return `${BASE.kucoin}/api/v1/market/candles?type=${KUCOIN_TYPE[interval]}&symbol=${s}&startAt=${startAt}&endAt=${endAt}`;
    }
    case 'okx':
      return before !== undefined
        ? `${BASE.okx}/api/v5/market/history-candles?instId=${s}&bar=${OKX_BAR[interval]}&limit=${clamp(n, 1, OKX_HISTORY_PER_CALL)}&after=${before}`
        : `${BASE.okx}/api/v5/market/candles?instId=${s}&bar=${OKX_BAR[interval]}&limit=${n}`;
    case 'bitget':
      return `${BASE.bitget}/api/v2/spot/market/candles?symbol=${s}&granularity=${BITGET_GRANULARITY[interval]}&limit=${n}${before !== undefined ? `&endTime=${before - 1}` : ''}`;
  }
}

/** The smallest size the exchange allows that is at least what was asked, at most 50. */
const bookSize = (levels: number): number => [5, 10, 20, 50].find((x) => x >= levels) ?? 50;

export function depthUrl(exchange: ExchangeType, symbol: string, levels: number): string {
  const s = need(exchange, symbol);
  const n = bookSize(levels);
  switch (exchange) {
    case 'binance':
      return `${BASE.binance}/api/v3/depth?symbol=${s}&limit=${n}`;
    case 'mexc':
      return `${BASE.mexc}/api/v3/depth?symbol=${s}&limit=${n}`;
    case 'kucoin':
      return `${BASE.kucoin}/api/v1/market/orderbook/level2_20?symbol=${s}`;
    case 'okx':
      return `${BASE.okx}/api/v5/market/books?instId=${s}&sz=${n}`;
    case 'bitget':
      return `${BASE.bitget}/api/v2/spot/market/orderbook?symbol=${s}&type=step0&limit=${n}`;
  }
}

export function tradesUrl(exchange: ExchangeType, symbol: string, limit: number): string {
  const s = need(exchange, symbol);
  const n = clamp(limit, 1, 100);
  switch (exchange) {
    case 'binance':
      return `${BASE.binance}/api/v3/trades?symbol=${s}&limit=${n}`;
    case 'mexc':
      return `${BASE.mexc}/api/v3/trades?symbol=${s}&limit=${n}`;
    case 'kucoin':
      return `${BASE.kucoin}/api/v1/market/histories?symbol=${s}`;
    case 'okx':
      return `${BASE.okx}/api/v5/market/trades?instId=${s}&limit=${n}`;
    case 'bitget':
      return `${BASE.bitget}/api/v2/spot/market/fills?symbol=${s}&limit=${n}`;
  }
}

export const PARSE_CANDLES: Record<ExchangeType, (body: unknown) => ChartCandle[]> = {
  binance: parseBinanceCandles,
  mexc: parseMexcCandles,
  kucoin: parseKucoinCandles,
  okx: parseOkxCandles,
  bitget: parseBitgetCandles,
};

export const PARSE_DEPTH: Record<ExchangeType, (body: unknown) => { bids: DepthLevel[]; asks: DepthLevel[] }> = {
  binance: parseBinanceDepth,
  mexc: parseMexcDepth,
  kucoin: parseKucoinDepth,
  okx: parseOkxDepth,
  bitget: parseBitgetDepth,
};

export const PARSE_TRADES: Record<ExchangeType, (body: unknown) => PublicTrade[]> = {
  binance: parseBinanceTrades,
  mexc: parseMexcTrades,
  kucoin: parseKucoinTrades,
  okx: parseOkxTrades,
  bitget: parseBitgetTrades,
};
