import { Test, TestingModule } from '@nestjs/testing';
import { AutoTraderService, AutoTraderConfig } from '../app/auto-trade/auto-trade.service';

describe('AutoTraderService', () => {
  let service: AutoTraderService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [AutoTraderService],
    }).compile();
    service = module.get(AutoTraderService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('getConfig returns default config with paperMode true', () => {
    const cfg = service.getConfig();
    expect(cfg.paperMode).toBe(true);
    expect(cfg.enabled).toBe(false);
  });

  it('updateConfig merges partial patches', () => {
    const updated = service.updateConfig({ tradeSize: 0.01 } as Partial<AutoTraderConfig>);
    expect(updated.tradeSize).toBe(0.01);
  });

  it('getLastOpportunities returns an array', () => {
    const opps = service.getLastOpportunities();
    expect(Array.isArray(opps)).toBe(true);
  });
});
