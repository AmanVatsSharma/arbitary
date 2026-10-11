import { parseExportQuery, parsePruneBody, parseSummaryQuery, parseTradesQuery } from './query';

describe('parseTradesQuery', () => {
  it('defaults to 100 rows of any mode', () => {
    expect(parseTradesQuery({})).toEqual({ ok: true, value: { limit: 100, mode: undefined } });
  });
  it('reads a limit from 1 to 500 and a mode', () => {
    expect(parseTradesQuery({ limit: '250', mode: 'live' })).toEqual({ ok: true, value: { limit: 250, mode: 'live' } });
    expect(parseTradesQuery({ mode: 'dry_run' })).toMatchObject({ ok: true, value: { mode: 'dry_run' } });
  });
  it('refuses a limit out of range, a fraction, or a mode that is not a real one', () => {
    for (const q of [{ limit: '0' }, { limit: '501' }, { limit: '1.5' }, { mode: 'off' }, { mode: 'paper' }]) expect(parseTradesQuery(q)).toMatchObject({ ok: false });
  });
});

describe('parseSummaryQuery', () => {
  it('defaults to 24 hours and accepts 1 to 720', () => {
    expect(parseSummaryQuery({})).toEqual({ ok: true, value: { hours: 24 } });
    expect(parseSummaryQuery({ hours: '720' })).toEqual({ ok: true, value: { hours: 720 } });
    expect(parseSummaryQuery({ hours: '0' })).toMatchObject({ ok: false });
    expect(parseSummaryQuery({ hours: '721' })).toMatchObject({ ok: false });
    expect(parseSummaryQuery({ hours: 'x' })).toMatchObject({ ok: false });
  });
});

describe('parsePruneBody', () => {
  it('accepts one of the two history tables and a number of days', () => {
    expect(parsePruneBody({ table: 'arb_shadow', olderThanDays: 30 })).toEqual({ ok: true, value: { table: 'arb_shadow', olderThanDays: 30 } });
    expect(parsePruneBody({ table: 'arb_bot_trades', olderThanDays: 1 })).toMatchObject({ ok: true });
  });
  it('refuses any other table (orders, fills, credentials are never deletable from here)', () => {
    for (const table of ['arb_orders', 'arb_fills', 'arb_credentials', 'arb_settings', 'arb_audit_log', 'users; drop table x', undefined]) {
      expect(parsePruneBody({ table, olderThanDays: 30 })).toMatchObject({ ok: false });
    }
  });
  it('refuses days that are not a whole number from 1 to 3650, so nothing recent is wiped by a typo', () => {
    for (const olderThanDays of [0, -1, 0.5, 3651, '30', null, undefined, NaN]) expect(parsePruneBody({ table: 'arb_shadow', olderThanDays })).toMatchObject({ ok: false });
  });
  it('refuses a body that is not an object', () => {
    expect(parsePruneBody(null)).toMatchObject({ ok: false });
  });
});

describe('parseExportQuery', () => {
  it('needs a table and defaults to a week', () => {
    expect(parseExportQuery({ table: 'shadow' })).toEqual({ ok: true, value: { table: 'shadow', hours: 168 } });
    expect(parseExportQuery({ table: 'trades', hours: '24' })).toEqual({ ok: true, value: { table: 'trades', hours: 24 } });
  });
  it('refuses an unknown table and hours out of range', () => {
    expect(parseExportQuery({})).toMatchObject({ ok: false });
    expect(parseExportQuery({ table: 'orders' })).toMatchObject({ ok: false });
    expect(parseExportQuery({ table: 'shadow', hours: '0' })).toMatchObject({ ok: false });
    expect(parseExportQuery({ table: 'shadow', hours: '9000' })).toMatchObject({ ok: false });
  });
});
