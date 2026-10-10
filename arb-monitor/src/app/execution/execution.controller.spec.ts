import { TradesController } from '../trades/trades.controller';
import { ExecutionController } from './execution.controller';

const req = { headers: { 'x-real-ip': '203.0.113.9' } };

describe('cancel passes the market along (both routes the UI can use)', () => {
  it('POST /execution/cancel/:id forwards ?symbol= to the service', async () => {
    const execution = { cancelOrder: jest.fn(async () => ({ id: '77', status: 'cancelled' })) };
    const controller = new ExecutionController(execution as never);
    await controller.cancelOrder('77', req, 'mexc', 'ETHUSDT');
    expect(execution.cancelOrder).toHaveBeenCalledWith('77', { ip: '203.0.113.9' }, 'mexc', 'ETHUSDT');
  });

  it('POST /execution/cancel/:id without ?symbol= behaves as before', async () => {
    const execution = { cancelOrder: jest.fn(async () => null) };
    const controller = new ExecutionController(execution as never);
    const out = await controller.cancelOrder('77', req, undefined);
    expect(execution.cancelOrder).toHaveBeenCalledWith('77', { ip: '203.0.113.9' }, undefined, undefined);
    expect(out).toEqual({ order: { id: '77', status: 'not_found' } });
  });

  it('POST /trades/cancel/:id forwards ?symbol= to the service', async () => {
    const execution = { cancelOrder: jest.fn(async () => ({ id: '77', status: 'cancelled' })) };
    const controller = new TradesController(execution as never, {} as never, {} as never);
    await controller.cancelOrder('77', req, 'okx', 'SOLUSDT');
    expect(execution.cancelOrder).toHaveBeenCalledWith('77', { ip: '203.0.113.9' }, 'okx', 'SOLUSDT');
  });
});
