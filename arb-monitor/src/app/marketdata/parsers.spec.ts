import { readFileSync } from 'fs';
import { join } from 'path';
import {
  parseBinanceCandles,
  parseBinanceDepth,
  parseBinanceTrades,
  parseKucoinCandles,
  parseKucoinDepth,
  parseKucoinTrades,
  parseMexcCandles,
  parseMexcDepth,
  parseMexcTrades,
  parseBitgetCandles,
  parseBitgetDepth,
  parseBitgetTrades,
  parseOkxCandles,
  parseOkxDepth,
  parseOkxTrades,
} from './parsers';

// binance-*, mexc-*, kucoin-* are real responses captured on 2026-10-10; okx-* are hand-built from OKX's documented
// shapes because okx.com was unreachable from the dev machine (see __fixtures__/README.md).
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, '__fixtures__', `${name}.json`), 'utf8'));

const GARBAGE: unknown[] = [null, undefined, {}, [], 'oops', 42, { code: -1121, msg: 'Invalid interval.' }, { data: 'x' }, { data: [null, 5, 'a'] }];

const ascending = (xs: Array<{ t: number }>) => xs.every((x, i) => i === 0 || x.t > xs[i - 1].t);

describe('candle parsers', () => {
  it('reads Binance klines: open time, OHLC and base volume, oldest first', () => {
    const c = parseBinanceCandles(fixture('binance-klines'));
    expect(c).toHaveLength(3);
    expect(c[0]).toEqual({ t: 1791621900000, o: 2494.23, h: 2496.56, l: 2493.41, c: 2496.29, v: 367.7108 });
    expect(ascending(c)).toBe(true);
  });

  it('reads MEXC klines the same way (a different precision, the same layout)', () => {
    const c = parseMexcCandles(fixture('mexc-klines'));
    expect(c[0]).toEqual({ t: 1791621900000, o: 2494.35, h: 2496.36, l: 2493.65, c: 2496.14, v: 162.91334 });
  });

  it('reads KuCoin candles: seconds to milliseconds, columns are open, CLOSE, HIGH, LOW, and newest first becomes oldest first', () => {
    const c = parseKucoinCandles(fixture('kucoin-candles'));
    expect(c).toHaveLength(4);
    expect(ascending(c)).toBe(true);
    expect(c[c.length - 1]).toEqual({ t: 1791623700000, o: 2497, c: 2496.64, h: 2497.53, l: 2495.82, v: 65.9305514 });
  });

  it('reads OKX candles (hand-built fixture): open, HIGH, LOW, close order, newest first becomes oldest first', () => {
    const c = parseOkxCandles(fixture('okx-candles'));
    expect(c).toHaveLength(3);
    expect(ascending(c)).toBe(true);
    expect(c[2]).toEqual({ t: 1791623700000, o: 2497, h: 2497.53, l: 2495.82, c: 2496.64, v: 65.93 });
  });

  it.each([
    ['a high below the low', [1791621900000, '10', '9', '11', '10', '1']],
    ['a zero price', [1791621900000, '0', '10', '9', '10', '1']],
    ['a negative volume', [1791621900000, '10', '11', '9', '10', '-1']],
    ['text where a number belongs', [1791621900000, 'x', '11', '9', '10', '1']],
    ['a missing time', [null, '10', '11', '9', '10', '1']],
  ])('drops a row with %s instead of drawing it', (_label, row) => {
    expect(parseBinanceCandles([row])).toEqual([]);
  });

  it('keeps the good rows when one row is bad', () => {
    const good = (fixture('binance-klines') as unknown[][])[0];
    expect(parseBinanceCandles([[1, 'x'], good])).toHaveLength(1);
  });

  it.each(GARBAGE)('never throws on garbage (%p)', (input) => {
    expect(parseBinanceCandles(input)).toEqual([]);
    expect(parseMexcCandles(input)).toEqual([]);
    expect(parseKucoinCandles(input)).toEqual([]);
    expect(parseOkxCandles(input)).toEqual([]);
  });
});

describe('depth parsers', () => {
  it('reads Binance depth: bids highest first, asks lowest first', () => {
    const d = parseBinanceDepth(fixture('binance-depth'));
    expect(d.bids[0]).toEqual([2496.91, 47.2152]);
    expect(d.asks[0]).toEqual([2496.92, 30.5652]);
    expect(d.bids).toHaveLength(5);
    expect(d.bids.every((b, i) => i === 0 || b[0] < d.bids[i - 1][0])).toBe(true);
    expect(d.asks.every((a, i) => i === 0 || a[0] > d.asks[i - 1][0])).toBe(true);
  });

  it('reads MEXC and KuCoin depth', () => {
    expect(parseMexcDepth(fixture('mexc-depth')).bids[0]).toEqual([2496.93, 0.67665]);
    const k = parseKucoinDepth(fixture('kucoin-depth'));
    expect(k.bids[0]).toEqual([2496.63, 0.8988255]);
    expect(k.asks[0][0]).toBe(2496.64);
    expect(k.bids).toHaveLength(6);
  });

  it('reads OKX depth, ignoring the two extra columns (hand-built fixture)', () => {
    const o = parseOkxDepth(fixture('okx-books'));
    expect(o.bids).toEqual([[2496.6, 8.1], [2496.5, 1.9]]);
    expect(o.asks).toEqual([[2496.7, 10.5], [2496.8, 4.2]]);
  });

  it('puts an unsorted book in order and drops empty and broken levels', () => {
    const d = parseBinanceDepth({ bids: [['1', '2'], ['3', '4'], ['5', '0'], ['x', '1'], ['2', '-1']], asks: [['9', '1'], ['7', '1']] });
    expect(d.bids).toEqual([[3, 4], [1, 2]]);
    expect(d.asks).toEqual([[7, 1], [9, 1]]);
  });

  it.each(GARBAGE)('never throws on garbage (%p)', (input) => {
    for (const parse of [parseBinanceDepth, parseMexcDepth, parseKucoinDepth, parseOkxDepth]) {
      expect(parse(input)).toEqual({ bids: [], asks: [] });
    }
  });
});

describe('trade parsers', () => {
  it('reads Binance trades: the TAKER side is the opposite of isBuyerMaker, newest first', () => {
    const t = parseBinanceTrades(fixture('binance-trades'));
    expect(t).toHaveLength(3);
    expect(t[0].t).toBeGreaterThanOrEqual(t[1].t);
    const sell = t.find((x) => x.price === 2496.91 && x.qty === 0.2334);
    expect(sell?.side).toBe('sell'); // isBuyerMaker true: the buyer was resting, the taker sold
    const buy = t.find((x) => x.price === 2496.92);
    expect(buy).toMatchObject({ id: '4421740369', side: 'buy', qty: 0.0058, t: 1791624410642 });
  });

  it('gives MEXC trades unique ids even though MEXC sends none', () => {
    const t = parseMexcTrades(fixture('mexc-trades'));
    expect(t.length).toBeGreaterThan(0);
    expect(new Set(t.map((x) => x.id)).size).toBe(t.length);
    expect(t.every((x) => x.id !== '')).toBe(true);
    expect(t[0].side).toBe('sell');
  });

  it('reads KuCoin trades: nanoseconds to milliseconds, oldest first becomes newest first', () => {
    const t = parseKucoinTrades(fixture('kucoin-trades'));
    expect(t).toHaveLength(6);
    expect(t[0].t).toBeGreaterThanOrEqual(t[t.length - 1].t);
    expect(t[t.length - 1]).toMatchObject({ t: 1791624278562, price: 2496.71, qty: 0.004, side: 'sell' });
  });

  it('reads OKX trades (hand-built fixture)', () => {
    const t = parseOkxTrades(fixture('okx-trades'));
    expect(t[0]).toEqual({ id: '130639475', t: 1791624410642, price: 2496.7, qty: 0.12, side: 'buy' });
    expect(t[1].side).toBe('sell');
  });

  it('drops a trade with a bad price, size or time', () => {
    expect(parseBinanceTrades([{ id: 1, price: '0', qty: '1', time: 5, isBuyerMaker: false }])).toEqual([]);
    expect(parseBinanceTrades([{ id: 1, price: '1', qty: 'x', time: 5, isBuyerMaker: false }])).toEqual([]);
    expect(parseBinanceTrades([{ id: 1, price: '1', qty: '1', time: 'soon', isBuyerMaker: false }])).toEqual([]);
  });

  it.each(GARBAGE)('never throws on garbage (%p)', (input) => {
    expect(parseBinanceTrades(input)).toEqual([]);
    expect(parseMexcTrades(input)).toEqual([]);
    expect(parseKucoinTrades(input)).toEqual([]);
    expect(parseOkxTrades(input)).toEqual([]);
  });
});

// Bitget: the fixtures are trimmed copies of real public responses captured on 2026-10-13.
describe('Bitget parsers', () => {
  it('reads candles: [openTime(ms), open, high, low, close, baseVolume, quoteVolume, usdtVolume], oldest first', () => {
    const c = parseBitgetCandles(fixture('bitget-candles'));
    expect(c).toHaveLength(5);
    expect(c[0]).toEqual({ t: 1791871200000, o: 83673.22, h: 83804.13, l: 83571.71, c: 83764.54, v: 63.316786 });
    expect(c[4]).toEqual({ t: 1791885600000, o: 83627.75, h: 83667.63, l: 83435.06, c: 83490.6, v: 21.466214 });
    expect(ascending(c)).toBe(true);
  });

  it('reads the book: {asks, bids, ts} with [price, size] as text, best price first', () => {
    const b = parseBitgetDepth(fixture('bitget-depth'));
    expect(b.asks[0]).toEqual([83486.17, 0.631247]);
    expect(b.bids[0]).toEqual([83486.16, 0.302111]);
    expect(b.asks).toHaveLength(5);
    expect(b.bids).toHaveLength(5);
    expect(b.asks.every((l, i) => i === 0 || l[0] >= b.asks[i - 1][0])).toBe(true);
    expect(b.bids.every((l, i) => i === 0 || l[0] <= b.bids[i - 1][0])).toBe(true);
  });

  it('reads recent trades, newest first, with the taker side', () => {
    const t = parseBitgetTrades(fixture('bitget-trades'));
    expect(t).toHaveLength(5);
    expect(t[0]).toEqual({ id: '1493846765792378880', t: 1791886743972, price: 83490.6, qty: 0.003622, side: 'sell' });
    expect(t[1]).toMatchObject({ price: 83484.91, qty: 0.000017, side: 'buy' });
    expect(t.every((x, i) => i === 0 || x.t <= t[i - 1].t)).toBe(true);
  });

  it('drops a bad candle, level or trade instead of repairing it', () => {
    expect(parseBitgetCandles({ data: [['1', '0', '2', '1', '1', '1'], ['2', '1', '1', '2', '1', '1']] })).toEqual([]);
    expect(parseBitgetDepth({ data: { asks: [['0', '1'], ['5', '0'], ['x', '1']], bids: [] } }).asks).toEqual([]);
    expect(parseBitgetTrades({ data: [{ tradeId: '1', side: 'buy', price: '0', size: '1', ts: '5' }] })).toEqual([]);
    expect(parseBitgetTrades({ data: [{ tradeId: '1', side: 'maybe', price: '1', size: '1', ts: '5' }] })).toEqual([]);
  });

  it.each(GARBAGE)('never throws on garbage (%p)', (input) => {
    expect(parseBitgetCandles(input)).toEqual([]);
    expect(parseBitgetDepth(input)).toEqual({ bids: [], asks: [] });
    expect(parseBitgetTrades(input)).toEqual([]);
  });
});
