import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { SettingsValidationError } from './settings.service';
import { TraderController } from './trader.controller';
import { TraderNotReadyError } from './trader.service';

const req = { headers: { 'x-real-ip': '203.0.113.9' } };

function make() {
  const trader = {
    state: jest.fn(() => ({ mode: 'off' })),
    setMode: jest.fn(async () => undefined),
    halt: jest.fn(async () => undefined),
    trades: jest.fn(async () => []),
    summary: jest.fn(async () => ({ windowHours: 24, rows: [], bySymbol: [] })),
  };
  const settings = { update: jest.fn(async (b: unknown) => ({ mode: 'off', trader: b })) };
  const audit = { record: jest.fn(async () => undefined) };
  return { c: new TraderController(trader as never, settings as never, audit as never), trader, settings, audit };
}

describe('TraderController: state and lists', () => {
  it('returns the trader state', () => {
    const { c } = make();
    expect(c.state()).toEqual({ mode: 'off' });
  });

  it('lists trades and the summary with validated parameters', async () => {
    const { c, trader } = make();
    await c.trades({ limit: '50', mode: 'live' });
    expect(trader.trades).toHaveBeenCalledWith(50, 'live');
    await c.summary({ hours: '48' });
    expect(trader.summary).toHaveBeenCalledWith(48);
    await expect(c.trades({ limit: '0' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.summary({ hours: 'x' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('TraderController: mode', () => {
  it('switches to a dry run, passing the real client IP', async () => {
    const { c, trader } = make();
    await c.mode({ mode: 'dry_run' }, req);
    expect(trader.setMode).toHaveBeenCalledWith('dry_run', '203.0.113.9');
  });

  it('refuses live without the typed confirmation, and says what to type', async () => {
    const { c, trader } = make();
    const err = await c.mode({ mode: 'live' }, req).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'confirmation_required', message: expect.stringContaining('TRADE LIVE') });
    expect(trader.setMode).not.toHaveBeenCalled();
  });

  it('switches to live with the confirmation', async () => {
    const { c, trader } = make();
    await c.mode({ mode: 'live', confirm: 'TRADE LIVE' }, req);
    expect(trader.setMode).toHaveBeenCalledWith('live', '203.0.113.9');
  });

  it('says 409 when no two exchanges can trade, and 403 when the server owner has switched it off', async () => {
    const a = make();
    a.trader.setMode.mockRejectedValue(new TraderNotReadyError('needs two'));
    await expect(a.c.mode({ mode: 'live', confirm: 'TRADE LIVE' }, req)).rejects.toBeInstanceOf(ConflictException);
    const b = make();
    b.trader.setMode.mockRejectedValue(new Error('Auto-trading is switched off on this server (AUTOTRADE_ENABLED=false).'));
    await expect(b.c.mode({ mode: 'dry_run' }, req)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses an unknown mode', async () => {
    await expect(make().c.mode({ mode: 'on' }, req)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('stops the trader on request', async () => {
    const { c, trader } = make();
    await c.halt(req);
    expect(trader.halt).toHaveBeenCalledWith(expect.stringMatching(/stopped by you/i));
  });
});

describe('TraderController: settings', () => {
  it('saves a valid update, and records it', async () => {
    const { c, settings, audit } = make();
    const out = await c.updateSettings({ trader: { minNetBps: 12 } }, req);
    expect(settings.update).toHaveBeenCalledWith({ trader: { minNetBps: 12 } });
    expect(out).toMatchObject({ mode: 'off' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'trader.settings', outcome: 'ok', ip: '203.0.113.9' }));
  });

  it('answers 400 with the reasons for an invalid update, and 503 when the database is down', async () => {
    const a = make();
    a.settings.update.mockRejectedValue(new SettingsValidationError(['trader.minNetBps must be between 0 and 1000.']));
    const err = await a.c.updateSettings({ trader: { minNetBps: -1 } }, req).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'invalid_settings', errors: ['trader.minNetBps must be between 0 and 1000.'] });
    const b = make();
    b.settings.update.mockRejectedValue(new DatabaseUnavailableError());
    await expect(b.c.updateSettings({}, req)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
