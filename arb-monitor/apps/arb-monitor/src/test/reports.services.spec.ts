import { Test, TestingModule } from '@nestjs/testing';
import { ReportsService } from '../app/reports/reports.service';

describe('ReportsService', () => {
  let service: ReportsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ReportsService],
    }).compile();
    service = module.get(ReportsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('getTradeReport returns zeros on an empty session', () => {
    const report = service.getTradeReport();
    expect(report.totalTrades).toBe(0);
    expect(report.winRate).toBe(0);
    expect(report.profitFactor).toBe(0);
  });

  it('getSessionStats returns startingBalance', () => {
    const stats = service.getSessionStats();
    expect(stats.startingBalance).toBe(50_000);
    expect(typeof stats.ordersPlaced).toBe('number');
  });
});
