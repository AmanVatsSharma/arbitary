import { defaultSettings, LIVE_CONFIRMATION, parseModeRequest, parseSettingsUpdate, restoreSettings } from './settings';

describe('defaultSettings', () => {
  it('starts off, on standard fees, with cautious limits', () => {
    const s = defaultSettings();
    expect(s.mode).toBe('off');
    expect(s.scanner.feeBps).toEqual({ binance: 10, okx: 10, kucoin: 10, mexc: 5, bitget: 10 });
    expect(s.scanner).toMatchObject({ minVolumeUsd: 250_000, maxGrossBps: 300, maxSpreadBps: 50 });
    expect(s.trader).toMatchObject({ minNetBps: 8, minProfitUsd: 0.05, maxNotionalUsd: 100, maxTradesPerHour: 20, maxDailyLossUsd: 5, cooldownSec: 60 });
    expect(s.trader.allowedExchanges).toEqual(['binance', 'okx', 'kucoin', 'mexc', 'bitget']);
    expect(s.trader.allowSymbols).toEqual([]);
    expect(s.trader.blockSymbols).toEqual([]);
  });

  it('passes its own validation, unchanged', () => {
    const d = defaultSettings();
    expect(parseSettingsUpdate({}, d)).toEqual({ ok: true, value: d });
  });
});

describe('parseSettingsUpdate', () => {
  const base = defaultSettings();

  it('changes only what it is given and keeps the rest', () => {
    const r = parseSettingsUpdate({ trader: { minNetBps: 15 }, scanner: { feeBps: { mexc: 2 } } }, base);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.trader.minNetBps).toBe(15);
      expect(r.value.trader.maxNotionalUsd).toBe(100);
      expect(r.value.scanner.feeBps).toEqual({ binance: 10, okx: 10, kucoin: 10, mexc: 2, bitget: 10 });
    }
  });

  it('never changes the mode: that has its own request', () => {
    const r = parseSettingsUpdate({ mode: 'live' }, base);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.mode).toBe('off');
  });

  it('refuses numbers that are not numbers or are out of range, naming the field', () => {
    const r = parseSettingsUpdate({ trader: { minNetBps: -1, maxNotionalUsd: 0, maxTradesPerHour: 1000, cooldownSec: 'x' }, scanner: { feeBps: { binance: 500 }, maxGrossBps: 5 } }, base);
    expect(r.ok).toBe(false);
    const text = r.ok === false ? r.errors.join(' | ') : '';
    for (const part of ['minNetBps', 'maxNotionalUsd', 'maxTradesPerHour', 'cooldownSec', 'feeBps', 'maxGrossBps']) expect(text).toContain(part);
  });

  it('refuses an unknown exchange, and fewer than two allowed exchanges', () => {
    expect(parseSettingsUpdate({ trader: { allowedExchanges: ['binance', 'ftx'] } }, base).ok).toBe(false);
    expect(parseSettingsUpdate({ trader: { allowedExchanges: ['binance'] } }, base).ok).toBe(false);
    expect(parseSettingsUpdate({ trader: { allowedExchanges: [] } }, base).ok).toBe(false);
    const ok = parseSettingsUpdate({ trader: { allowedExchanges: ['okx', 'mexc', 'okx'] } }, base);
    expect(ok.ok && ok.value.trader.allowedExchanges).toEqual(['okx', 'mexc']);
  });

  it('cleans symbol lists: trims, upper-cases, removes repeats, keeps only USDT symbols', () => {
    const r = parseSettingsUpdate({ trader: { allowSymbols: [' xdpusdt ', 'XDPUSDT', 'GMTUSDT'], blockSymbols: ['pyrusdt'] } }, base);
    expect(r.ok && r.value.trader.allowSymbols).toEqual(['GMTUSDT', 'XDPUSDT']);
    expect(r.ok && r.value.trader.blockSymbols).toEqual(['PYRUSDT']);
    expect(parseSettingsUpdate({ trader: { allowSymbols: ['ETHBTC'] } }, base).ok).toBe(false);
    expect(parseSettingsUpdate({ trader: { blockSymbols: 'XDPUSDT' } }, base).ok).toBe(false);
  });

  it('caps the length of a symbol list', () => {
    const many = Array.from({ length: 201 }, (_, i) => `A${i}USDT`);
    expect(parseSettingsUpdate({ trader: { blockSymbols: many } }, base).ok).toBe(false);
  });

  it('refuses a body that is not an object', () => {
    expect(parseSettingsUpdate(null, base).ok).toBe(false);
    expect(parseSettingsUpdate('x', base).ok).toBe(false);
    expect(parseSettingsUpdate([], base).ok).toBe(false);
  });

  it('refuses a profit and a net gap that do not fit together: both must be sensible, not both zero', () => {
    const r = parseSettingsUpdate({ trader: { minNetBps: 0, minProfitUsd: 0 } }, base);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.errors.join(' ')).toMatch(/at least one/i);
  });
});

describe('parseModeRequest', () => {
  it('accepts off and dry_run with nothing else', () => {
    expect(parseModeRequest({ mode: 'off' })).toEqual({ ok: true, value: 'off' });
    expect(parseModeRequest({ mode: 'dry_run' })).toEqual({ ok: true, value: 'dry_run' });
  });

  it('needs the exact typed confirmation for live', () => {
    expect(parseModeRequest({ mode: 'live' }).ok).toBe(false);
    expect(parseModeRequest({ mode: 'live', confirm: 'trade live' }).ok).toBe(false);
    expect(parseModeRequest({ mode: 'live', confirm: 'yes' }).ok).toBe(false);
    expect(parseModeRequest({ mode: 'live', confirm: LIVE_CONFIRMATION })).toEqual({ ok: true, value: 'live' });
    expect(LIVE_CONFIRMATION).toBe('TRADE LIVE');
  });

  it('refuses anything else', () => {
    expect(parseModeRequest({ mode: 'on' }).ok).toBe(false);
    expect(parseModeRequest({}).ok).toBe(false);
    expect(parseModeRequest(null).ok).toBe(false);
  });
});

describe('restoreSettings (what is read back from the database)', () => {
  it('returns the defaults for nothing, junk or a corrupt value: a bad row never loosens anything', () => {
    for (const raw of [null, undefined, 'x', 42, [], { trader: { maxNotionalUsd: 1e9 } }]) {
      expect(restoreSettings(raw as never)).toEqual(defaultSettings());
    }
  });

  it('restores saved settings, and never resumes live: it comes back off', () => {
    const saved = { ...defaultSettings(), mode: 'live' as const };
    saved.trader.minNetBps = 12;
    const r = restoreSettings(JSON.parse(JSON.stringify(saved)));
    expect(r.trader.minNetBps).toBe(12);
    expect(r.mode).toBe('off');
  });

  it('restores a document saved before Bitget existed: the owner\'s values stay, Bitget gets the standard fee, and it is not in the allowed list until ticked', () => {
    const old = JSON.parse(JSON.stringify(defaultSettings()));
    delete old.scanner.feeBps.bitget;
    old.scanner.feeBps.mexc = 4;
    old.trader.allowedExchanges = ['binance', 'okx', 'kucoin', 'mexc'];
    old.trader.maxNotionalUsd = 10;
    old.mode = 'dry_run';
    const r = restoreSettings(old);
    expect(r.scanner.feeBps).toEqual({ binance: 10, okx: 10, kucoin: 10, mexc: 4, bitget: 10 });
    expect(r.trader.allowedExchanges).toEqual(['binance', 'okx', 'kucoin', 'mexc']);
    expect(r.trader.maxNotionalUsd).toBe(10);
    expect(r.mode).toBe('dry_run');
  });

  it('accepts bitget in the allowed list and in the fees', () => {
    const r = parseSettingsUpdate({ scanner: { feeBps: { bitget: 8 } }, trader: { allowedExchanges: ['okx', 'bitget'] } }, defaultSettings());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.scanner.feeBps.bitget).toBe(8);
      expect(r.value.trader.allowedExchanges).toEqual(['okx', 'bitget']);
    }
  });

  it('resumes a dry run, which sends nothing', () => {
    const saved = { ...defaultSettings(), mode: 'dry_run' as const };
    expect(restoreSettings(JSON.parse(JSON.stringify(saved))).mode).toBe('dry_run');
  });
});
