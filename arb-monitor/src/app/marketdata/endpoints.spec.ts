import { candlesUrl, depthUrl, INTERVAL_MS, MAX_CANDLES_PER_CALL, tradesUrl, venueSymbol } from './endpoints';

const NOW = 1_791_624_000_000; // an arbitrary "now", in ms

describe('venueSymbol', () => {
  it('keeps the app form for Binance and MEXC and writes the dash form for KuCoin and OKX', () => {
    expect(venueSymbol('binance', 'ETHUSDT')).toBe('ETHUSDT');
    expect(venueSymbol('mexc', 'ETHUSDT')).toBe('ETHUSDT');
    expect(venueSymbol('kucoin', 'ETHUSDT')).toBe('ETH-USDT');
    expect(venueSymbol('okx', '1000SATSUSDT')).toBe('1000SATS-USDT');
    expect(venueSymbol('bitget', 'ETHUSDT')).toBe('ETHUSDT');
  });

  it('is null for anything that is not a USDT symbol', () => {
    expect(venueSymbol('kucoin', 'ETHBTC')).toBeNull();
    expect(venueSymbol('binance', 'eth/usdt')).toBeNull();
  });
});

describe('INTERVAL_MS', () => {
  it('has the length of every supported timeframe', () => {
    expect(INTERVAL_MS['1m']).toBe(60_000);
    expect(INTERVAL_MS['1h']).toBe(3_600_000);
    expect(INTERVAL_MS['1d']).toBe(86_400_000);
    expect(INTERVAL_MS['1w']).toBe(7 * 86_400_000);
  });
});

describe('candlesUrl', () => {
  it('Binance: the latest N candles, or the N before a time', () => {
    expect(candlesUrl('binance', 'ETHUSDT', '15m', 3, undefined, NOW)).toBe('https://api.binance.com/api/v3/klines?symbol=ETHUSDT&interval=15m&limit=3');
    expect(candlesUrl('binance', 'ETHUSDT', '1w', 500, 1_700_000_000_000, NOW)).toBe(
      'https://api.binance.com/api/v3/klines?symbol=ETHUSDT&interval=1w&limit=500&endTime=1699999999999',
    );
  });

  it('never asks for more candles per call than the exchange gives', () => {
    expect(MAX_CANDLES_PER_CALL).toEqual({ binance: 1000, mexc: 500, kucoin: 1500, okx: 300, bitget: 1000 });
    expect(candlesUrl('bitget', 'ETHUSDT', '1m', 5000, undefined, NOW)).toContain('limit=1000');
    expect(candlesUrl('binance', 'ETHUSDT', '1m', 5000, undefined, NOW)).toContain('limit=1000');
    expect(candlesUrl('mexc', 'ETHUSDT', '1m', 5000, undefined, NOW)).toContain('limit=500');
  });

  it('MEXC: spells the hour 60m and the week 1W (it rejects 1h and 1w)', () => {
    expect(candlesUrl('mexc', 'ETHUSDT', '1h', 2, undefined, NOW)).toBe('https://api.mexc.com/api/v3/klines?symbol=ETHUSDT&interval=60m&limit=2');
    expect(candlesUrl('mexc', 'ETHUSDT', '1w', 2, undefined, NOW)).toContain('interval=1W');
    expect(candlesUrl('mexc', 'ETHUSDT', '4h', 2, undefined, NOW)).toContain('interval=4h');
  });

  it('KuCoin: its own timeframe names, the dash symbol, and a window in seconds', () => {
    const url = candlesUrl('kucoin', 'ETHUSDT', '15m', 3, undefined, NOW);
    expect(url).toBe('https://api.kucoin.com/api/v1/market/candles?type=15min&symbol=ETH-USDT&startAt=1791621300&endAt=1791624000');
    expect(candlesUrl('kucoin', 'ETHUSDT', '1h', 3, undefined, NOW)).toContain('type=1hour');
    expect(candlesUrl('kucoin', 'ETHUSDT', '1d', 3, undefined, NOW)).toContain('type=1day');
    expect(candlesUrl('kucoin', 'ETHUSDT', '1w', 3, undefined, NOW)).toContain('type=1week');
  });

  it('KuCoin: pages back by ending the window just before the given time', () => {
    const url = candlesUrl('kucoin', 'ETHUSDT', '15m', 100, 1_791_000_000_000, NOW);
    expect(url).toContain('endAt=1790999999');
    expect(url).toContain(`startAt=${1790999999 - 100 * 900}`);
  });

  it('OKX (unverified, from its docs): latest candles, and the history endpoint for older ones; UTC days and weeks', () => {
    expect(candlesUrl('okx', 'ETHUSDT', '1h', 3, undefined, NOW)).toBe('https://www.okx.com/api/v5/market/candles?instId=ETH-USDT&bar=1H&limit=3');
    expect(candlesUrl('okx', 'ETHUSDT', '1d', 3, undefined, NOW)).toContain('bar=1Dutc');
    expect(candlesUrl('okx', 'ETHUSDT', '1w', 3, undefined, NOW)).toContain('bar=1Wutc');
    expect(candlesUrl('okx', 'ETHUSDT', '15m', 500, undefined, NOW)).toContain('limit=300');
    const older = candlesUrl('okx', 'ETHUSDT', '15m', 500, 1_700_000_000_000, NOW);
    expect(older).toContain('/api/v5/market/history-candles?');
    expect(older).toContain('after=1700000000000');
    expect(older).toContain('limit=100');
  });

  it('Bitget: its own timeframe names, UTC days and weeks, and the window ends just before the given time to page back', () => {
    expect(candlesUrl('bitget', 'ETHUSDT', '1h', 3, undefined, NOW)).toBe('https://api.bitget.com/api/v2/spot/market/candles?symbol=ETHUSDT&granularity=1h&limit=3');
    expect(candlesUrl('bitget', 'ETHUSDT', '1m', 3, undefined, NOW)).toContain('granularity=1min');
    expect(candlesUrl('bitget', 'ETHUSDT', '5m', 3, undefined, NOW)).toContain('granularity=5min');
    expect(candlesUrl('bitget', 'ETHUSDT', '15m', 3, undefined, NOW)).toContain('granularity=15min');
    expect(candlesUrl('bitget', 'ETHUSDT', '30m', 3, undefined, NOW)).toContain('granularity=30min');
    expect(candlesUrl('bitget', 'ETHUSDT', '4h', 3, undefined, NOW)).toContain('granularity=4h');
    expect(candlesUrl('bitget', 'ETHUSDT', '1d', 3, undefined, NOW)).toContain('granularity=1Dutc');
    expect(candlesUrl('bitget', 'ETHUSDT', '1w', 3, undefined, NOW)).toContain('granularity=1Wutc');
    expect(candlesUrl('bitget', 'ETHUSDT', '1h', 500, 1_700_000_000_000, NOW)).toBe(
      'https://api.bitget.com/api/v2/spot/market/candles?symbol=ETHUSDT&granularity=1h&limit=500&endTime=1699999999999',
    );
  });

  it('refuses to build a URL for a symbol the exchange cannot write', () => {
    expect(() => candlesUrl('kucoin', 'ETHBTC', '1m', 3, undefined, NOW)).toThrow(/symbol/i);
  });
});

describe('depthUrl', () => {
  it('asks each exchange for the book in its own way', () => {
    expect(depthUrl('binance', 'ETHUSDT', 20)).toBe('https://api.binance.com/api/v3/depth?symbol=ETHUSDT&limit=20');
    expect(depthUrl('mexc', 'ETHUSDT', 20)).toBe('https://api.mexc.com/api/v3/depth?symbol=ETHUSDT&limit=20');
    expect(depthUrl('kucoin', 'ETHUSDT', 20)).toBe('https://api.kucoin.com/api/v1/market/orderbook/level2_20?symbol=ETH-USDT');
    expect(depthUrl('okx', 'ETHUSDT', 20)).toBe('https://www.okx.com/api/v5/market/books?instId=ETH-USDT&sz=20');
    expect(depthUrl('bitget', 'ETHUSDT', 20)).toBe('https://api.bitget.com/api/v2/spot/market/orderbook?symbol=ETHUSDT&type=step0&limit=20');
  });

  it('uses the nearest size the exchange allows, never more than 50', () => {
    expect(depthUrl('binance', 'ETHUSDT', 7)).toContain('limit=10');
    expect(depthUrl('binance', 'ETHUSDT', 1000)).toContain('limit=50');
    expect(depthUrl('binance', 'ETHUSDT', 1)).toContain('limit=5');
  });
});

describe('tradesUrl', () => {
  it('asks each exchange for its recent public trades', () => {
    expect(tradesUrl('binance', 'ETHUSDT', 50)).toBe('https://api.binance.com/api/v3/trades?symbol=ETHUSDT&limit=50');
    expect(tradesUrl('mexc', 'ETHUSDT', 50)).toBe('https://api.mexc.com/api/v3/trades?symbol=ETHUSDT&limit=50');
    expect(tradesUrl('kucoin', 'ETHUSDT', 50)).toBe('https://api.kucoin.com/api/v1/market/histories?symbol=ETH-USDT');
    expect(tradesUrl('okx', 'ETHUSDT', 50)).toBe('https://www.okx.com/api/v5/market/trades?instId=ETH-USDT&limit=50');
    expect(tradesUrl('bitget', 'ETHUSDT', 50)).toBe('https://api.bitget.com/api/v2/spot/market/fills?symbol=ETHUSDT&limit=50');
  });

  it('caps the count', () => {
    expect(tradesUrl('binance', 'ETHUSDT', 9999)).toContain('limit=100');
  });
});
