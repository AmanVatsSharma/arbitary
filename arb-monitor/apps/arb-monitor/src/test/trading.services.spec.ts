import { Test, TestingModule } from '@nestjs/testing';
import { RiskService } from '../app/risk/risk.service';

describe('RiskService', () => {
  let service: RiskService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [RiskService],
    }).compile();
    service = module.get(RiskService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should return default limits', () => {
    const limits = service.getLimits();
    expect(limits.maxOrderSize).toBe(0.05);
    expect(limits.minNetProfitPct).toBe(0.02);
  });

  it('should pass an order below maxOrderSize', () => {
    const result = service.checkOrder({ exchange: 'binance', side: 'buy', size: 0.001, price: 60_000, type: 'market' } as any);
    expect(result.passed).toBe(true);
  });

  it('should reject an order above maxOrderSize', () => {
    const result = service.checkOrder({ exchange: 'binance', side: 'buy', size: 1, price: 60_000, type: 'market' } as any);
    expect(result.passed).toBe(false);
    expect(result.violations.length).toBeGreaterThan(0);
  });

  it('should score a trade report', () => {
    const report = service.scoreTradeReport({
      buyExchange: 'binance',
      sellExchange: 'okx',
      buyPrice: 60_000,
      sellPrice: 60_200,
      size: 0.01,
      netPct: 0.15,
      grossPct: 0.2,
    } as any);
    expect(report.approved).toBe(true);
    expect(report.score).toBeGreaterThan(0);
  });

  it('should reject a trade below minNetProfitPct', () => {
    const report = service.scoreTradeReport({
      buyExchange: 'binance',
      sellExchange: 'okx',
      buyPrice: 60_000,
      sellPrice: 60_005,
      size: 0.01,
      netPct: 0.005,
      grossPct: 0.01,
    } as any);
    expect(report.approved).toBe(false);
  });
});
