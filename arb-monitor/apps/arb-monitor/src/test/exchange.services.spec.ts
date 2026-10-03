import { Test, TestingModule } from '@nestjs/testing';
import { ExchangeService } from '../app/exchange/exchange.service';

describe('ExchangeService', () => {
  let service: ExchangeService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ExchangeService],
    }).compile();
    service = module.get(ExchangeService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('getSupportedExchanges returns known exchanges', () => {
    const exchanges = service.getSupportedExchanges();
    expect(exchanges).toContain('binance');
    expect(exchanges).toContain('okx');
    expect(exchanges).toContain('kucoin');
    expect(exchanges).toContain('mexc');
  });

  it('getTicker returns a BinanceTicker-like shape for a known symbol', async () => {
    const ticker = await service.getTicker('binance', 'BTCUSDT');
    expect(ticker).toBeDefined();
    expect(typeof ticker.symbol).toBe('string');
    expect(typeof ticker.lastPrice).toBe('number');
    expect(ticker.lastPrice).toBeGreaterThan(0);
  });

  it('probeLatency returns LatencySummary with a numeric latencyMs', async () => {
    const summary = await service.probeLatency('binance');
    expect(summary).toBeDefined();
    expect(summary.exchange).toBe('binance');
    expect(summary.currentLatencyMs).toBeGreaterThanOrEqual(0);
  });

  it('getProbeHistory returns an array', async () => {
    const history = service.getProbeHistory('binance');
    expect(Array.isArray(history)).toBe(true);
  });

  it('setErrorState updates exchange status', async () => {
    service.setErrorState('binance', 'test outage');
    const summary = await service.probeLatency('binance');
    expect(summary.status).toBe('degraded');
  });
});
