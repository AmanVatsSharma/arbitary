import { Test, TestingModule } from '@nestjs/testing';
import { PnLCalculatorService } from './pnl-calculator.service';
import { DatabaseService } from '../database/database.service';

describe('PnLCalculatorService', () => {
  let service: PnLCalculatorService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PnLCalculatorService,
        // Spec-only stand-in: persistence needs Postgres; these tests are about the maths.
        {
          provide: DatabaseService,
          useValue: { isReady: false, savePnlReport: jest.fn(), loadPnlReports: jest.fn() },
        },
      ],
    }).compile();

    service = module.get(PnLCalculatorService);
  });

  it('returns a PnLReport with correct shape', () => {
    const pnl = service.calculateTradePnl({
      orderId: 'test-1',
      exchange: 'binance',
      side: 'buy',
      status: 'filled',
      filledSize: 0.01,
      avgFillPrice: 50000,
      fee: 0,
      netCost: 500,
      timestamp: new Date().toISOString(),
    });
    expect(pnl.tradeId).toBe('test-1');
    expect(typeof pnl.netPnl).toBe('number');
    expect(typeof pnl.profitable).toBe('boolean');
    expect(typeof pnl.classification).toBe('string');
  });

  it('calculates profit on buy side with zero fee', () => {
    const pnl = service.calculateTradePnl({
      orderId: 'test-buy',
      exchange: 'binance',
      side: 'buy',
      status: 'filled',
      filledSize: 0.01,
      avgFillPrice: 50000,
      fee: 0,
      netCost: 500,
      timestamp: new Date().toISOString(),
    });
    expect(pnl.netPnl).toBeGreaterThan(0);
    expect(pnl.profitable).toBe(true);
  });

  it('calculates loss on sell side with zero fee', () => {
    const pnl = service.calculateTradePnl({
      orderId: 'test-sell',
      exchange: 'binance',
      side: 'sell',
      status: 'filled',
      filledSize: 0.01,
      avgFillPrice: 50000,
      fee: 0,
      netCost: 500,
      timestamp: new Date().toISOString(),
    });
    expect(pnl.netPnl).toBeLessThan(0);
    expect(pnl.profitable).toBe(false);
  });

  it('accumulates P&L across multiple trades via record()', () => {
    const r1 = service.calculateTradePnl({
      orderId: 't1',
      exchange: 'binance',
      side: 'buy',
      status: 'filled',
      filledSize: 0.01,
      avgFillPrice: 50000,
      fee: 0,
      netCost: 500,
      timestamp: new Date().toISOString(),
    });
    service.record(r1);

    const r2 = service.calculateTradePnl({
      orderId: 't2',
      exchange: 'binance',
      side: 'buy',
      status: 'filled',
      filledSize: 0.01,
      avgFillPrice: 50000,
      fee: 0,
      netCost: 500,
      timestamp: new Date().toISOString(),
    });
    service.record(r2);

    const history = service.getHistory();
    expect(history.length).toBe(2);
    expect(typeof service.calculateCumulativePnl()).toBe('number');
  });

  it('returns history after record()', () => {
    const r = service.calculateTradePnl({
      orderId: 'h1',
      exchange: 'binance',
      side: 'sell',
      status: 'filled',
      filledSize: 0.01,
      avgFillPrice: 50000,
      fee: 0,
      netCost: 500,
      timestamp: new Date().toISOString(),
    });
    service.record(r);

    const history = service.getHistory();
    expect(history.length).toBe(1);
    expect(history[0].tradeId).toBe('h1');
  });

  it('calculates Sharpe ratio', () => {
    const returns = [1, 2, 3, 4, 5];
    const sharpe = service.calculateSharpe(returns);
    expect(typeof sharpe).toBe('number');
    expect(sharpe).not.toBeNaN();
  });

  it('estimates max drawdown', () => {
    const r = service.calculateTradePnl({
      orderId: 'md1',
      exchange: 'binance',
      side: 'sell',
      status: 'filled',
      filledSize: 0.01,
      avgFillPrice: 50000,
      fee: 0,
      netCost: 500,
      timestamp: new Date().toISOString(),
    });
    service.record(r);

    const dd = service.estimateMaxDrawdown();
    expect(typeof dd).toBe('number');
  });
});
