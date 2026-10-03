import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { LimitsValidationError } from './limits';
import { SettingsController } from './settings.controller';

const req = { headers: { 'x-real-ip': '203.0.113.9' } };

function make() {
  const credentials = {
    status: jest.fn(),
    connect: jest.fn(async () => ({ connected: true })),
    disconnect: jest.fn(async () => ({ connected: false })),
  };
  const limits = {
    get: jest.fn(async () => ({ symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 })),
    put: jest.fn(),
  };
  const audit = { recent: jest.fn(async () => []), record: jest.fn(async () => undefined) };
  const db = { dailyNotionalSince: jest.fn(async (_since: Date) => 412.5) };
  return {
    c: new SettingsController(credentials as never, limits as never, audit as never, db as never),
    credentials, limits, audit, db,
  };
}

describe('SettingsController', () => {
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
    expect(credentials.connect).toHaveBeenCalledWith('k', 's', '203.0.113.9');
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
