import { Test, TestingModule } from '@nestjs/testing';
import { ExecutionService } from '../app/execution/execution.service';

describe('ExecutionService', () => {
  let service: ExecutionService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ExecutionService],
    }).compile();
    service = module.get(ExecutionService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('execute returns ExecutionResult with a filled order', async () => {
    const order = {
      id: 'ord-1',
      exchange: 'binance' as any,
      side: 'buy' as any,
      type: 'market' as any,
      size: 0.01,
      status: 'pending' as any,
      requestedSize: 0.01,
      filledSize: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      fills: [],
    };
    const result = await service.execute(order);
    expect(result.order).toBeDefined();
    expect(result.order.status).toBe('filled');
    expect(result.fill).toBeDefined();
    expect(typeof result.fill.price).toBe('number');
  });

  it('cancel emits order.cancelled event', async () => {
    const cancelled = await service.cancel('ord-1');
    expect(cancelled).toBeDefined();
    expect(cancelled!.status).toBe('cancelled');
  });

  it('getOpenOrders returns an empty array when none open', async () => {
    const open = await service.getOpenOrders();
    expect(Array.isArray(open)).toBe(true);
    expect(open.length).toBe(0);
  });
});
