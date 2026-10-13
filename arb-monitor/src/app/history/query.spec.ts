import { parseDaysQuery, parseOrdersQuery, parsePairsQuery } from './query';

const TODAY = '2026-10-13';

describe('parseOrdersQuery', () => {
  it('defaults to today, every exchange and state, and the first 100 orders', () => {
    expect(parseOrdersQuery({}, TODAY)).toEqual({
      ok: true,
      value: { from: TODAY, to: TODAY, exchange: undefined, statusGroup: 'all', side: undefined, symbol: undefined, source: undefined, limit: 100, offset: 0 },
    });
  });

  it('reads one day as both ends, or a range, and every filter in its own form', () => {
    expect(parseOrdersQuery({ from: '2026-10-11', to: '2026-10-13', exchange: 'OKX', status: 'filled', side: 'sell', symbol: 'btc', source: 'trader', limit: '25', offset: '50' }, TODAY)).toEqual({
      ok: true,
      value: { from: '2026-10-11', to: '2026-10-13', exchange: 'okx', statusGroup: 'filled', side: 'sell', symbol: 'BTC', source: 'trader', limit: 25, offset: 50 },
    });
    expect(parseOrdersQuery({ day: '2026-10-12' }, TODAY)).toMatchObject({ ok: true, value: { from: '2026-10-12', to: '2026-10-12' } });
  });

  it.each([
    [{ from: '2026-10-14', to: '2026-10-13' }, 'from'],
    [{ from: '2025-01-01', to: '2026-10-13' }, 'range'],
    [{ from: '13-10-2026' }, 'from'],
    [{ to: '2026-02-30' }, 'to'],
    [{ exchange: 'bybit' }, 'exchange'],
    [{ status: 'weird' }, 'status'],
    [{ side: 'hold' }, 'side'],
    [{ symbol: 'btc;drop' }, 'symbol'],
    [{ symbol: 'A'.repeat(16) }, 'symbol'],
    [{ source: 'robot' }, 'source'],
    [{ limit: '0' }, 'limit'],
    [{ limit: '501' }, 'limit'],
    [{ limit: 'abc' }, 'limit'],
    [{ offset: '-1' }, 'offset'],
    [{ offset: '1.5' }, 'offset'],
  ])('rejects %j and names %s', (input, field) => {
    const r = parseOrdersQuery(input as Record<string, unknown>, TODAY);
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.message).toContain(field);
  });

  it('accepts the future day only up to today: history of a day that has not happened is refused', () => {
    expect(parseOrdersQuery({ from: '2026-10-14', to: '2026-10-14' }, TODAY).ok).toBe(false);
  });

  it('accepts bitget as an exchange', () => {
    expect(parseOrdersQuery({ exchange: 'bitget' }, TODAY)).toMatchObject({ ok: true, value: { exchange: 'bitget' } });
  });
});

describe('parsePairsQuery', () => {
  it('takes a day range and defaults to today', () => {
    expect(parsePairsQuery({}, TODAY)).toEqual({ ok: true, value: { from: TODAY, to: TODAY } });
    expect(parsePairsQuery({ from: '2026-10-01', to: '2026-10-13' }, TODAY)).toEqual({ ok: true, value: { from: '2026-10-01', to: '2026-10-13' } });
    expect(parsePairsQuery({ from: '2026-10-13', to: '2026-10-01' }, TODAY).ok).toBe(false);
  });
});

describe('parseDaysQuery', () => {
  it('defaults to the last 30 days and bounds the count to 1 to 92', () => {
    expect(parseDaysQuery({}, TODAY)).toEqual({ ok: true, value: { days: 30, from: '2026-09-14', to: TODAY } });
    expect(parseDaysQuery({ days: '1' }, TODAY)).toEqual({ ok: true, value: { days: 1, from: TODAY, to: TODAY } });
    expect(parseDaysQuery({ days: '92' }, TODAY).ok).toBe(true);
    expect(parseDaysQuery({ days: '93' }, TODAY).ok).toBe(false);
    expect(parseDaysQuery({ days: '0' }, TODAY).ok).toBe(false);
    expect(parseDaysQuery({ days: 'x' }, TODAY).ok).toBe(false);
  });
});
