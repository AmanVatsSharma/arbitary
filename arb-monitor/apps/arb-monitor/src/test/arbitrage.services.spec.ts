import { Test, TestingModule } from '@nestjs/testing';
import { ArbitrageService } from '../app/arbitrage/arbitrage.service';

describe('ArbitrageService', () => {
  let service: ArbitrageService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ArbitrageService],
    }).compile();
    service = module.get(ArbitrageService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('getOpportunities returns an array', () => {
    const opportunities = service.getOpportunities();
    expect(Array.isArray(opportunities)).toBe(true);
  });

  it('getQuotes returns an array', () => {
    const quotes = service.getQuotes();
    expect(Array.isArray(quotes)).toBe(true);
  });

  it('getRouteStats returns per-route aggregates', () => {
    const stats = service.getRouteStats();
    expect(Array.isArray(stats)).toBe(true);
  });
});
