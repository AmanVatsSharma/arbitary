import { normaliseSymbolsInput, parseLimitsForm, type LimitsFormInput, type LimitsFormResult } from './limits-form';

/** The jest tsconfig is non-strict, where `!r.ok` does not narrow; compare explicitly. */
function errorsOf(r: LimitsFormResult) {
  if (r.ok === true) throw new Error('expected validation to fail');
  return r.errors;
}

const valid: LimitsFormInput = { symbols: 'BTCUSDT', maxOrderUsd: '250', maxDailyUsd: '1000' };

describe('parseLimitsForm', () => {
  it('accepts valid input and normalises symbols', () => {
    const r = parseLimitsForm({ symbols: ' btcusdt, ethusdt ,BTCUSDT,', maxOrderUsd: '250.5', maxDailyUsd: '1000' });
    expect(r).toEqual({ ok: true, value: { symbols: ['BTCUSDT', 'ETHUSDT'], maxOrderUsd: 250.5, maxDailyUsd: 1000 } });
  });

  it('requires at least one symbol', () => {
    const r = parseLimitsForm({ ...valid, symbols: ' , ' });
    expect(errorsOf(r).symbols).toMatch(/at least one/i);
  });

  it('rejects a symbol that is not USDT-quoted and names it', () => {
    const r = parseLimitsForm({ ...valid, symbols: 'BTCUSDT, ETHBTC' });
    expect(errorsOf(r).symbols).toContain('ETHBTC');
  });

  it('rejects more than 20 distinct symbols', () => {
    const many = Array.from({ length: 21 }, (_, i) => `A${i}USDT`).join(',');
    const r = parseLimitsForm({ ...valid, symbols: many });
    expect(errorsOf(r).symbols).toMatch(/at most 20/i);
  });

  it.each([
    ['empty', ''],
    ['zero', '0'],
    ['negative', '-5'],
    ['text', 'abc'],
    ['exponent', '1e3'],
    ['two dots', '1.2.3'],
    ['over the cap', '10000001'],
  ])('rejects a %s per-order amount', (_label, text) => {
    const r = parseLimitsForm({ ...valid, maxOrderUsd: text });
    expect(errorsOf(r).maxOrderUsd).toBeTruthy();
  });

  it('rejects an invalid daily amount on the daily field', () => {
    const r = parseLimitsForm({ ...valid, maxDailyUsd: '' });
    expect(errorsOf(r).maxDailyUsd).toBeTruthy();
  });

  it('rejects a per-order limit above the daily limit, on the per-order field', () => {
    const r = parseLimitsForm({ ...valid, maxOrderUsd: '2000', maxDailyUsd: '1000' });
    expect(errorsOf(r).maxOrderUsd).toMatch(/cannot exceed the max daily/i);
  });

  it('allows per-order equal to daily', () => {
    expect(parseLimitsForm({ ...valid, maxOrderUsd: '1000' }).ok).toBe(true);
  });

  it('reports every bad field at once', () => {
    const r = parseLimitsForm({ symbols: '', maxOrderUsd: 'x', maxDailyUsd: 'y' });
    expect(Object.keys(errorsOf(r)).sort()).toEqual(['maxDailyUsd', 'maxOrderUsd', 'symbols']);
  });
});

describe('normaliseSymbolsInput', () => {
  it('upper-cases, trims, drops empties and re-joins', () => {
    expect(normaliseSymbolsInput(' btcusdt,  ethusdt ,, ')).toBe('BTCUSDT, ETHUSDT');
  });
  it('returns an empty string for blank input', () => {
    expect(normaliseSymbolsInput('  ,  ')).toBe('');
  });
});
