import { normaliseSymbolsInput, parseLimitsForm, type LimitsFormInput, type LimitsFormResult } from './limits-form';

/** The jest tsconfig is non-strict, where `!r.ok` does not narrow; compare explicitly. */
function errorsOf(r: LimitsFormResult) {
  if (r.ok === true) throw new Error('expected validation to fail');
  return r.errors;
}

const valid: LimitsFormInput = {
  symbols: 'BTCUSDT', maxOrderUsd: '250', maxDailyUsd: '1000',
  allowAnySymbol: true, maxSpreadBps: '50', minVolume24hUsd: '250000',
};

describe('parseLimitsForm', () => {
  it('accepts valid input and normalises symbols', () => {
    const r = parseLimitsForm({ ...valid, symbols: ' btcusdt, ethusdt ,BTCUSDT,', maxOrderUsd: '250.5' });
    expect(r).toEqual({
      ok: true,
      value: { symbols: ['BTCUSDT', 'ETHUSDT'], maxOrderUsd: 250.5, maxDailyUsd: 1000, allowAnySymbol: true, maxSpreadBps: 50, minVolume24hUsd: 250000 },
    });
  });

  it('requires at least one symbol when any-symbol is off', () => {
    const r = parseLimitsForm({ ...valid, allowAnySymbol: false, symbols: ' , ' });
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
    const r = parseLimitsForm({ symbols: '', maxOrderUsd: 'x', maxDailyUsd: 'y', allowAnySymbol: false, maxSpreadBps: 'z', minVolume24hUsd: 'w' });
    expect(Object.keys(errorsOf(r)).sort()).toEqual(['maxDailyUsd', 'maxOrderUsd', 'maxSpreadBps', 'minVolume24hUsd', 'symbols']);
  });

  it('needs no symbol list when any-symbol is on', () => {
    const r = parseLimitsForm({ ...valid, allowAnySymbol: true, symbols: '' });
    expect(r).toEqual({ ok: true, value: expect.objectContaining({ symbols: [], allowAnySymbol: true }) });
  });

  it.each([['empty', ''], ['zero', '0'], ['above 1000', '1001'], ['text', 'wide'], ['negative', '-3']])(
    'rejects a %s spread limit',
    (_label, text) => {
      expect(errorsOf(parseLimitsForm({ ...valid, maxSpreadBps: text })).maxSpreadBps).toBeTruthy();
    },
  );

  it.each([['empty', ''], ['text', 'lots'], ['negative', '-1'], ['above the ceiling', '1000000001']])(
    'rejects a %s volume floor',
    (_label, text) => {
      expect(errorsOf(parseLimitsForm({ ...valid, minVolume24hUsd: text })).minVolume24hUsd).toBeTruthy();
    },
  );

  it('accepts a zero volume floor, which switches the rule off, and decimals in the spread', () => {
    const r = parseLimitsForm({ ...valid, minVolume24hUsd: '0', maxSpreadBps: '12.5' });
    expect(r).toEqual({ ok: true, value: expect.objectContaining({ minVolume24hUsd: 0, maxSpreadBps: 12.5 }) });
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
