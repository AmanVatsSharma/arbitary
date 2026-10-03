import { Test, TestingModule } from '@nestjs/testing';
import { ArbitrageEngine } from './arbitrage.engine';

describe('ArbitrageEngine', () => {
  let engine: ArbitrageEngine;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [ArbitrageEngine],
    }).compile();

    engine = module.get(ArbitrageEngine);
  });

  afterEach(() => {
    try { engine.stop(); } catch {}
    jest.clearAllMocks();
  });

  it('adds ticks per exchange', () => {
    engine.addTick('binance', {
      symbol: 'BTC/USDT',
      lastPrice: 50000,
      priceChangePercent: 0,
      highPrice: 51000,
      lowPrice: 49000,
      volume: 100,
      quoteVolume: 5_000_000,
      bidPrice: 49990,
      askPrice: 50010,
    });
    engine.addTick('okx', {
      symbol: 'BTC/USDT',
      lastPrice: 50100,
      priceChangePercent: 0,
      highPrice: 51100,
      lowPrice: 49100,
      volume: 100,
      quoteVolume: 5_010_000,
      bidPrice: 50100,
      askPrice: 50120,
    });
    expect(() => engine.start()).not.toThrow();
  });

  it('returns spread history', () => {
    engine.addTick('binance', {
      symbol: 'BTC/USDT',
      lastPrice: 50000,
      priceChangePercent: 0,
      highPrice: 51000,
      lowPrice: 49000,
      volume: 100,
      quoteVolume: 5_000_000,
      bidPrice: 49990,
      askPrice: 50010,
    });
    engine.addTick('okx', {
      symbol: 'BTC/USDT',
      lastPrice: 50100,
      priceChangePercent: 0,
      highPrice: 51100,
      lowPrice: 49100,
      volume: 100,
      quoteVolume: 5_010_000,
      bidPrice: 50100,
      askPrice: 50120,
    });

    const spreads = engine.getRecentSpreads();
    expect(Array.isArray(spreads)).toBe(true);
  });

  it('does not store spreads when single exchange', async () => {
    engine.addTick('binance', {
      symbol: 'BTC/USDT',
      lastPrice: 50000,
      priceChangePercent: 0,
      highPrice: 51000,
      lowPrice: 49000,
      volume: 100,
      quoteVolume: 5_000_000,
      bidPrice: 49990,
      askPrice: 50010,
    });

    await engine.evaluate(['binance'], ['BTC/USDT']);
    expect(engine.getRecentSpreads().length).toBe(0);
  });
});
