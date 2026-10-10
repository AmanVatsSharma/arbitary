import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InstrumentsController } from './instruments.controller';

const eth = { exchange: 'okx', symbol: 'ETHUSDT', base: 'ETH', quote: 'USDT', bid: 1, ask: 2, spreadBps: 3, volume24hUsd: 4, ageMs: 5 };

function make(over: { get?: unknown; catalogReady?: boolean } = {}) {
  const service = {
    get: jest.fn(() => (over.get === undefined ? eth : over.get)),
    catalogReady: jest.fn(() => over.catalogReady ?? true),
    searchPage: jest.fn(() => ({ items: [eth], total: 1 })),
    status: jest.fn(() => []),
  };
  return { controller: new InstrumentsController(service as never), service };
}

describe('GET /instruments/:exchange/:symbol', () => {
  it('returns the instrument when it is listed', () => {
    const { controller, service } = make();
    expect(controller.one('okx', 'ethusdt')).toBe(eth);
    expect(service.get).toHaveBeenCalledWith('okx', 'ETHUSDT');
  });

  it('is a 404 instrument_not_found when the exchange list has loaded and does not contain the symbol', () => {
    const { controller } = make({ get: null, catalogReady: true });
    expect.assertions(2);
    try {
      controller.one('okx', 'NOPEUSDT');
    } catch (e) {
      expect(e).toBeInstanceOf(NotFoundException);
      expect((e as NotFoundException).getResponse()).toMatchObject({ code: 'instrument_not_found' });
    }
  });

  it('is a 503 catalog_unavailable, naming the exchange, when the exchange list has not loaded (so "not listed" is never a guess)', () => {
    const { controller } = make({ get: null, catalogReady: false });
    expect.assertions(3);
    try {
      controller.one('okx', 'ETHUSDT');
    } catch (e) {
      expect(e).toBeInstanceOf(ServiceUnavailableException);
      expect((e as ServiceUnavailableException).getResponse()).toMatchObject({ code: 'catalog_unavailable' });
      expect(JSON.stringify((e as ServiceUnavailableException).getResponse())).toContain('OKX');
    }
  });

  it('is a 400 for a symbol that is not a USDT symbol, before asking the service', () => {
    const { controller, service } = make();
    expect(() => controller.one('okx', 'ETH/USDT')).toThrow(BadRequestException);
    expect(service.get).not.toHaveBeenCalled();
  });
});

describe('GET /instruments', () => {
  it('validates the query and returns the page with its total', () => {
    const { controller, service } = make();
    expect(controller.search({ exchange: 'mexc', q: 'eth', limit: '5' })).toEqual({ items: [eth], total: 1 });
    expect(service.searchPage).toHaveBeenCalledWith({ exchange: 'mexc', q: 'eth', limit: 5 });
    expect(() => controller.search({ exchange: 'bybit' })).toThrow(BadRequestException);
  });
});
