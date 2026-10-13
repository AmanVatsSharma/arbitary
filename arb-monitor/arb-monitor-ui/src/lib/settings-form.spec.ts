import type { ScannerSettings, TraderSettings } from '@arb-monitor/shared-types';
import { parseSymbolList, scannerFromForm, scannerToForm, STANDARD_FEES, traderFromForm, traderToForm } from './settings-form';

const trader: TraderSettings = {
  minNetBps: 8, minProfitUsd: 0.05, maxNotionalUsd: 100, maxTradesPerHour: 20, maxDailyLossUsd: 5, cooldownSec: 60,
  allowedExchanges: ['binance', 'okx', 'kucoin', 'mexc', 'bitget'], allowSymbols: ['GMTUSDT'], blockSymbols: ['PYRUSDT', 'XDPUSDT'],
};
const scanner: ScannerSettings = { feeBps: { binance: 10, okx: 10, kucoin: 10, mexc: 5, bitget: 10 }, minVolumeUsd: 250_000, maxGrossBps: 300, maxSpreadBps: 50 };

describe('parseSymbolList', () => {
  it('splits on commas, spaces and new lines, upper-cases and removes repeats and blanks', () => {
    expect(parseSymbolList(' gmtusdt, XDPUSDT\nxdpusdt  ;; pyrusdt ')).toEqual(['GMTUSDT', 'XDPUSDT', 'PYRUSDT']);
    expect(parseSymbolList('')).toEqual([]);
    expect(parseSymbolList('   \n ')).toEqual([]);
  });
});

describe('trader form', () => {
  it('shows the numbers as text and the symbol lists one per line', () => {
    const f = traderToForm(trader);
    expect(f).toMatchObject({ minNetBps: '8', minProfitUsd: '0.05', maxNotionalUsd: '100', maxTradesPerHour: '20', maxDailyLossUsd: '5', cooldownSec: '60', blockSymbols: 'PYRUSDT\nXDPUSDT', allowSymbols: 'GMTUSDT' });
    expect(f.allowedExchanges).toEqual(['binance', 'okx', 'kucoin', 'mexc', 'bitget']);
  });

  it('turns an edited form back into the update the server takes', () => {
    const f = { ...traderToForm(trader), minNetBps: '12.5', blockSymbols: 'abcusdt, defusdt', allowedExchanges: ['okx', 'mexc'] as const };
    const r = traderFromForm({ ...f, allowedExchanges: [...f.allowedExchanges] });
    expect(r).toEqual({
      ok: true,
      update: { minNetBps: 12.5, minProfitUsd: 0.05, maxNotionalUsd: 100, maxTradesPerHour: 20, maxDailyLossUsd: 5, cooldownSec: 60, allowedExchanges: ['okx', 'mexc'], allowSymbols: ['GMTUSDT'], blockSymbols: ['ABCUSDT', 'DEFUSDT'] },
    });
  });

  it('says which field is not a number, and refuses fewer than two exchanges, before anything is sent', () => {
    const r = traderFromForm({ ...traderToForm(trader), minProfitUsd: 'abc', cooldownSec: '', allowedExchanges: ['okx'] });
    expect(r.ok).toBe(false);
    if (r.ok === false) {
      expect(Object.keys(r.errors).sort()).toEqual(['allowedExchanges', 'cooldownSec', 'minProfitUsd']);
      expect(r.errors.allowedExchanges).toMatch(/two/i);
    }
  });

  it('round-trips unchanged', () => {
    const r = traderFromForm(traderToForm(trader));
    expect(r.ok && r.update).toEqual(trader);
  });
});

describe('scanner form', () => {
  it('shows the fees per exchange and the thresholds as text', () => {
    expect(scannerToForm(scanner)).toEqual({ feeBps: { binance: '10', okx: '10', kucoin: '10', mexc: '5', bitget: '10' }, minVolumeUsd: '250000', maxGrossBps: '300', maxSpreadBps: '50' });
  });

  it('turns it back into the update, and a fee that is not a number is an error naming the exchange', () => {
    const f = scannerToForm(scanner);
    expect(scannerFromForm({ ...f, feeBps: { ...f.feeBps, mexc: '2.5' } })).toEqual({ ok: true, update: { ...scanner, feeBps: { ...scanner.feeBps, mexc: 2.5 } } });
    const bad = scannerFromForm({ ...f, feeBps: { ...f.feeBps, okx: 'x' }, maxGrossBps: '' });
    expect(bad.ok).toBe(false);
    if (bad.ok === false) expect(Object.keys(bad.errors).sort()).toEqual(['fee.okx', 'maxGrossBps']);
  });

  it('knows what standard fees are, to put them back in one click', () => {
    expect(STANDARD_FEES).toEqual({ binance: 10, okx: 10, kucoin: 10, mexc: 5, bitget: 10 });
  });
});
