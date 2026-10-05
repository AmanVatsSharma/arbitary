import { BinanceExecutionStrategy } from '../binance-execution.strategy';

describe('BinanceExecutionStrategy as an ExchangeVenue', () => {
  const venue = new BinanceExecutionStrategy({ broadcastOrder: jest.fn() } as never);

  it('identifies itself', () => {
    expect(venue.id).toBe('binance');
    expect(venue.label).toBe('Binance');
  });

  it('classifies a 4xx refusal as definitive and anything else as unconfirmed', () => {
    expect(venue.classifyError(new Error('Binance POST /api/v3/order -> HTTP 400: {"code":-1013}'))).toBe('definitive');
    expect(venue.classifyError(new Error('fetch failed'))).toBe('unconfirmed');
    expect(venue.classifyError('HTTP 503')).toBe('unconfirmed');
  });
});
