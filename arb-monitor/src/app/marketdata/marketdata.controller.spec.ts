import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MarketDataController } from './marketdata.controller';
import { MarketDataBusyError, MarketDataDisabledError, MarketDataUnavailableError } from './marketdata.service';

function make(over: Partial<Record<'candles' | 'depth' | 'trades', jest.Mock>> = {}) {
  const service = {
    candles: over.candles ?? jest.fn(async () => ({ candles: [] })),
    depth: over.depth ?? jest.fn(async () => ({ bids: [], asks: [] })),
    trades: over.trades ?? jest.fn(async () => ({ trades: [] })),
  };
  return { controller: new MarketDataController(service as never), service };
}

const failure = async (p: Promise<unknown>): Promise<HttpException> => {
  try {
    await p;
  } catch (e) {
    return e as HttpException;
  }
  throw new Error('expected a failure');
};

describe('MarketDataController', () => {
  it('validates the query and passes it to the service', async () => {
    const { controller, service } = make();
    await controller.candles({ exchange: 'mexc', symbol: 'ethusdt', interval: '1h', limit: '5' });
    expect(service.candles).toHaveBeenCalledWith({ exchange: 'mexc', symbol: 'ETHUSDT', interval: '1h', limit: 5, before: undefined });
    await controller.depth({ symbol: 'ETHUSDT' });
    expect(service.depth).toHaveBeenCalledWith({ exchange: 'binance', symbol: 'ETHUSDT', levels: 20 });
    await controller.trades({ symbol: 'ETHUSDT', limit: '10' });
    expect(service.trades).toHaveBeenCalledWith({ exchange: 'binance', symbol: 'ETHUSDT', limit: 10 });
  });

  it('answers 400 invalid_input for a bad query, before any exchange is called', async () => {
    const { controller, service } = make();
    const e = await failure(controller.candles({ symbol: 'nope' }));
    expect(e).toBeInstanceOf(BadRequestException);
    expect(e.getResponse()).toMatchObject({ code: 'invalid_input' });
    expect(service.candles).not.toHaveBeenCalled();
  });

  it('answers 429 busy when the server is already reading that exchange as often as it allows', async () => {
    const { controller } = make({ candles: jest.fn(async () => { throw new MarketDataBusyError('binance'); }) });
    const e = await failure(controller.candles({ symbol: 'ETHUSDT' }));
    expect(e.getStatus()).toBe(429);
    expect(e.getResponse()).toMatchObject({ code: 'busy' });
  });

  it('answers 502 market_data_unavailable, naming the exchange, when it cannot be read', async () => {
    const { controller } = make({ depth: jest.fn(async () => { throw new MarketDataUnavailableError('OKX: timed out after 10000 ms'); }) });
    const e = await failure(controller.depth({ symbol: 'ETHUSDT', exchange: 'okx' }));
    expect(e).toBeInstanceOf(BadGatewayException);
    expect(e.getResponse()).toMatchObject({ code: 'market_data_unavailable', message: expect.stringContaining('OKX') });
  });

  it('answers 503 market_data_disabled when the kill switch is on', async () => {
    const { controller } = make({ trades: jest.fn(async () => { throw new MarketDataDisabledError(); }) });
    const e = await failure(controller.trades({ symbol: 'ETHUSDT' }));
    expect(e).toBeInstanceOf(ServiceUnavailableException);
    expect(e.getResponse()).toMatchObject({ code: 'market_data_disabled' });
  });

  it('lets an error it does not know about through, so it is not disguised', async () => {
    const { controller } = make({ candles: jest.fn(async () => { throw new TypeError('bug'); }) });
    await expect(controller.candles({ symbol: 'ETHUSDT' })).rejects.toBeInstanceOf(TypeError);
  });
});
