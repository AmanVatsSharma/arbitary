import { parseEnabledVenues } from './enabled-venues';
import { classifyHttpError, classifyVenueError, OrderNotSentError } from './venue';
import { VenueRegistry } from './venue-registry';

describe('parseEnabledVenues', () => {
  it('defaults to binance only', () => {
    expect(parseEnabledVenues(undefined)).toEqual(['binance']);
    expect(parseEnabledVenues('')).toEqual(['binance']);
    expect(parseEnabledVenues('   ')).toEqual(['binance']);
  });

  it('reads a comma list, ignoring case and spaces, in a fixed order without duplicates', () => {
    expect(parseEnabledVenues('binance,okx')).toEqual(['binance', 'okx']);
    expect(parseEnabledVenues(' OKX , mexc ')).toEqual(['okx', 'mexc']);
    expect(parseEnabledVenues('mexc,okx,okx')).toEqual(['okx', 'mexc']);
  });

  it('knows Bitget, listed after the other four', () => {
    expect(parseEnabledVenues('bitget,okx')).toEqual(['okx', 'bitget']);
    expect(parseEnabledVenues('binance,okx,kucoin,mexc,bitget')).toEqual(['binance', 'okx', 'kucoin', 'mexc', 'bitget']);
  });

  it('ignores unknown names and falls back to binance when nothing valid is left', () => {
    expect(parseEnabledVenues('okx,coinbase')).toEqual(['okx']);
    expect(parseEnabledVenues('coinbase')).toEqual(['binance']);
  });
});

describe('classifyHttpError', () => {
  it('treats an HTTP 4xx from the exchange as a definitive refusal', () => {
    expect(classifyHttpError('Binance POST /api/v3/order -> HTTP 400: {"code":-1013}')).toBe('definitive');
    expect(classifyHttpError('MEXC POST /api/v3/order -> HTTP 429: busy')).toBe('definitive');
  });

  it('treats everything else as unconfirmed: the order may exist', () => {
    expect(classifyHttpError('fetch failed')).toBe('unconfirmed');
    expect(classifyHttpError('Binance POST /api/v3/order -> HTTP 502: bad gateway')).toBe('unconfirmed');
    expect(classifyHttpError('The operation was aborted due to timeout')).toBe('unconfirmed');
  });
});

describe('VenueRegistry', () => {
  const venue = (id: 'binance' | 'okx') => ({ id, label: id, isConfigured: true }) as never;

  it('finds a registered venue and reports which are enabled', () => {
    const r = new VenueRegistry([venue('binance'), venue('okx')], ['binance']);
    expect(r.get('okx')).toBeDefined();
    expect(r.isEnabled('binance')).toBe(true);
    expect(r.isEnabled('okx')).toBe(false);
    expect(r.enabledIds()).toEqual(['binance']);
  });

  it('lists every registered venue', () => {
    const r = new VenueRegistry([venue('binance'), venue('okx')], ['binance']);
    expect(r.all().map((v) => v.id)).toEqual(['binance', 'okx']);
  });

  it('returns undefined for an exchange with no adapter, even when enabled', () => {
    const r = new VenueRegistry([venue('binance')], ['binance', 'okx']);
    expect(r.isEnabled('okx')).toBe(true);
    expect(r.get('okx')).toBeUndefined();
  });
});

describe('classifyVenueError', () => {
  it('an order that was never sent is definitive, so it never counts toward the daily limit', () => {
    expect(classifyVenueError(new OrderNotSentError('size below the exchange minimum'))).toBe('definitive');
  });

  it('otherwise follows the HTTP rule', () => {
    expect(classifyVenueError(new Error('MEXC POST /api/v3/order -> HTTP 400: {"code":30002}'))).toBe('definitive');
    expect(classifyVenueError(new Error('This operation was aborted'))).toBe('unconfirmed');
    expect(classifyVenueError('boom')).toBe('unconfirmed');
  });
});
