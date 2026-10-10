import { readFileSync } from 'fs';
import { join } from 'path';
import {
  parseBinanceCatalog,
  parseBinancePrices,
  parseBinanceVolumes,
  parseKucoinCatalog,
  parseKucoinPrices,
  parseMexcCatalog,
  parseMexcPrices,
  parseMexcVolumes,
  parseOkxCatalog,
  parseOkxPrices,
} from './parsers';

// Binance, MEXC and KuCoin fixtures are trimmed real responses (2026-10-10). The OKX fixtures are hand-built from
// CCXT's parser because okx.com was unreachable from the dev machine; see __fixtures__/README.md.

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, '__fixtures__', `${name}.json`), 'utf8'));
const binanceExchangeInfo = fixture('binance-exchangeinfo');
const binanceBook = fixture('binance-book');
const binance24h = fixture('binance-24h');
const mexcExchangeInfo = fixture('mexc-exchangeinfo');
const mexcBook = fixture('mexc-book');
const mexc24h = fixture('mexc-24h');
const kucoinSymbols = fixture('kucoin-symbols');
const kucoinAll = fixture('kucoin-all');
const okxInstruments = fixture('okx-instruments');
const okxTickers = fixture('okx-tickers');

const GARBAGE: unknown[] = [null, undefined, {}, [], 'oops', 42, { code: -1121, msg: 'Invalid symbol.' }, { data: 'x' }];

describe('Binance parsers', () => {
  it('lists only trading USDT symbols, with the base asset', () => {
    const symbols = parseBinanceCatalog(binanceExchangeInfo).map((c) => c.symbol);
    expect(symbols).toEqual(['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
    expect(parseBinanceCatalog(binanceExchangeInfo)[0]).toEqual({ symbol: 'ETHUSDT', base: 'ETH' });
  });

  it('reads bid and ask as numbers and drops zero, non-USDT and crossed rows', () => {
    const rows = parseBinancePrices(binanceBook);
    expect(rows.map((r) => r.symbol)).toEqual(['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
    expect(rows[0]).toEqual({ symbol: 'ETHUSDT', bid: 2496.93, ask: 2496.94 });
  });

  it('reads 24h quote volume for USDT symbols and skips zero volume', () => {
    const v = parseBinanceVolumes(binance24h);
    expect(v.get('ETHUSDT')).toBeCloseTo(365640426.9385, 3);
    expect(v.has('ETHBTC')).toBe(false);
    expect(v.has('BCCUSDT')).toBe(false);
  });

  it.each(GARBAGE)('never throws on garbage input (%p)', (input) => {
    expect(parseBinanceCatalog(input)).toEqual([]);
    expect(parseBinancePrices(input)).toEqual([]);
    expect(parseBinanceVolumes(input).size).toBe(0);
  });
});

describe('MEXC parsers', () => {
  it('lists enabled USDT spot symbols only', () => {
    // PALMAIUSDT is a real row with isSpotTradingAllowed false; NMRETH is a real non-USDT row.
    expect(parseMexcCatalog(mexcExchangeInfo).map((c) => c.symbol)).toEqual(['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
  });

  it('reads prices and drops the zero row', () => {
    const rows = parseMexcPrices(mexcBook);
    expect(rows.map((r) => r.symbol)).toEqual(['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
    expect(rows[0]).toEqual({ symbol: 'ETHUSDT', bid: 2496.93, ask: 2496.94 });
  });

  it('reads 24h quote volume', () => {
    expect(parseMexcVolumes(mexc24h).get('ETHUSDT')).toBeCloseTo(143501211.92, 2);
  });

  it.each(GARBAGE)('never throws on garbage input (%p)', (input) => {
    expect(parseMexcCatalog(input)).toEqual([]);
    expect(parseMexcPrices(input)).toEqual([]);
    expect(parseMexcVolumes(input).size).toBe(0);
  });
});

describe('KuCoin parsers', () => {
  it('maps ETH-USDT to ETHUSDT and keeps only tradable USDT pairs', () => {
    const cat = parseKucoinCatalog(kucoinSymbols);
    expect(cat.map((c) => c.symbol)).toEqual(['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
    expect(cat[0]).toEqual({ symbol: 'ETHUSDT', base: 'ETH' });
  });

  it('takes buy and sell as bid and ask and volValue as 24h USD volume', () => {
    const rows = parseKucoinPrices(kucoinAll);
    expect(rows.map((r) => r.symbol)).toEqual(['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
    expect(rows[0].bid).toBe(2496.75);
    expect(rows[0].ask).toBe(2496.76);
    expect(rows[0].volume24hUsd).toBeCloseTo(64324216.08, 1);
  });

  it.each(GARBAGE)('never throws on garbage input (%p)', (input) => {
    expect(parseKucoinCatalog(input)).toEqual([]);
    expect(parseKucoinPrices(input)).toEqual([]);
  });
});

describe('OKX parsers (hand-built fixtures, unverified against okx.com)', () => {
  it('maps ETH-USDT to ETHUSDT and keeps only live USDT spot pairs', () => {
    expect(parseOkxCatalog(okxInstruments).map((c) => c.symbol)).toEqual(['ETHUSDT', 'BTCUSDT']);
  });

  it('takes bidPx and askPx, and volCcy24h (quote currency for spot) as USD volume', () => {
    const rows = parseOkxPrices(okxTickers);
    expect(rows.map((r) => r.symbol)).toEqual(['ETHUSDT', 'BTCUSDT']);
    expect(rows[0].bid).toBe(2496.68);
    expect(rows[0].ask).toBe(2496.69);
    expect(rows[0].volume24hUsd).toBeCloseTo(1029000000.25, 2);
  });

  it.each(GARBAGE)('never throws on garbage input (%p)', (input) => {
    expect(parseOkxCatalog(input)).toEqual([]);
    expect(parseOkxPrices(input)).toEqual([]);
  });
});
