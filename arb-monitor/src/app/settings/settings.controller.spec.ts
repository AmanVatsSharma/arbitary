import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { LimitsValidationError } from './limits';
import { SettingsController } from './settings.controller';

const req = { headers: { 'x-real-ip': '203.0.113.9' } };

function make() {
  const credentials = {
    status: jest.fn(async () => ({ exchange: 'binance' })),
    statusAll: jest.fn(async () => []),
    connect: jest.fn(async () => ({ connected: true })),
    disconnect: jest.fn(async () => ({ connected: false })),
  };
  const limits = {
    get: jest.fn(async () => ({ symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 })),
    put: jest.fn(),
  };
  const audit = { recent: jest.fn(async () => []), record: jest.fn(async () => undefined) };
  const db = { dailyNotionalSince: jest.fn(async (_since: Date) => 412.5) };
  const serverIp = { get: jest.fn(async () => ({ ipv4: '145.223.22.72', source: 'lookup', checkedAt: '2026-10-10T18:00:00.000Z', error: null })) };
  return {
    c: new SettingsController(credentials as never, limits as never, audit as never, db as never, serverIp as never),
    credentials, limits, audit, db, serverIp,
  };
}

describe('SettingsController', () => {
  it('tells the Settings page which IPv4 address to put on an exchange key whitelist', async () => {
    const { c, serverIp } = make();
    expect(await c.serverAddress()).toEqual({ ipv4: '145.223.22.72', source: 'lookup', checkedAt: '2026-10-10T18:00:00.000Z', error: null });
    expect(serverIp.get).toHaveBeenCalledTimes(1);
  });

  it('refuses any request that tries to set a base URL', () => {
    const { c, credentials } = make();
    expect(() =>
      c.connect({ apiKey: 'a', apiSecret: 'b', baseUrl: 'https://testnet.binance.vision' }, req),
    ).toThrow(BadRequestException);
    expect(credentials.connect).not.toHaveBeenCalled();
  });

  it('passes key, secret and the real client IP to the service', async () => {
    const { c, credentials } = make();
    await c.connect({ apiKey: 'k', apiSecret: 's' }, req);
    expect(credentials.connect).toHaveBeenCalledWith('binance', { apiKey: 'k', apiSecret: 's' }, '203.0.113.9');
  });

  it('lists every exchange and reads one by id', async () => {
    const { c, credentials } = make();
    await c.allExchanges();
    expect(credentials.statusAll).toHaveBeenCalled();
    await c.oneExchange('mexc');
    expect(credentials.status).toHaveBeenCalledWith('mexc');
  });

  it('connects a named exchange with its passphrase and confirmation, and the real client IP', async () => {
    const { c, credentials } = make();
    await c.connectExchange('kucoin', { apiKey: 'k', apiSecret: 's', passphrase: 'p', tradeOnlyConfirmed: true }, req);
    expect(credentials.connect).toHaveBeenCalledWith(
      'kucoin',
      { apiKey: 'k', apiSecret: 's', passphrase: 'p', tradeOnlyConfirmed: true },
      '203.0.113.9',
    );
  });

  it('refuses a base URL on every connect route', () => {
    const { c, credentials } = make();
    expect(() => c.connectExchange('mexc', { apiKey: 'a', apiSecret: 'b', baseUrl: 'https://evil.example' }, req)).toThrow(BadRequestException);
    expect(credentials.connect).not.toHaveBeenCalled();
  });

  it('answers 404 for an exchange id it does not know, on every route', () => {
    const { c, credentials } = make();
    expect(() => c.oneExchange('coinbase')).toThrow(NotFoundException);
    expect(() => c.connectExchange('coinbase', { apiKey: 'a', apiSecret: 'b' }, req)).toThrow(NotFoundException);
    expect(() => c.disconnectExchange('coinbase', req)).toThrow(NotFoundException);
    expect(credentials.connect).not.toHaveBeenCalled();
  });

  it('disconnects a named exchange', async () => {
    const { c, credentials } = make();
    await c.disconnectExchange('okx', req);
    expect(credentials.disconnect).toHaveBeenCalledWith('okx', '203.0.113.9');
  });

  it('turns limit validation errors into 400 and audits the change on success', async () => {
    const { c, limits, audit } = make();
    limits.put.mockRejectedValueOnce(new LimitsValidationError('bad'));
    await expect(c.putLimits({}, req)).rejects.toBeInstanceOf(BadRequestException);
    limits.put.mockResolvedValueOnce({ symbols: ['BTCUSDT'], maxOrderUsd: 10, maxDailyUsd: 20 });
    await c.putLimits({}, req);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'settings.limits.update', outcome: 'ok' }));
  });

  it('turns a missing database into 503 for limits', async () => {
    const { c, limits } = make();
    limits.get.mockRejectedValueOnce(new DatabaseUnavailableError());
    await expect(c.getLimits()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('lists only settings.* audit entries', async () => {
    const { c, audit } = make();
    await c.recentChanges();
    expect(audit.recent).toHaveBeenCalledWith(20, 'settings.');
  });

  it("reports today's accepted notional and the window start from the same ledger the guardrails use", async () => {
    const { c, db } = make();
    const usage = await c.usage();
    expect(usage.spentTodayUsd).toBe(412.5);
    expect(usage.windowStart).toMatch(/T00:00:00\.000Z$/);
    expect(db.dailyNotionalSince.mock.calls[0][0]).toBeInstanceOf(Date);
  });

  it('turns a missing database into 503 for usage', async () => {
    const { c, db } = make();
    db.dailyNotionalSince.mockRejectedValueOnce(new DatabaseUnavailableError());
    await expect(c.usage()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
