import { AuditService, maskIp, sanitizeDetail } from './audit.service';

describe('sanitizeDetail', () => {
  it('redacts anything that looks like a credential, at any depth', () => {
    const out = sanitizeDetail({
      keyHint: 'a1b2', apiKey: 'AAA', apiSecret: 'BBB', nested: { password: 'p', token: 't', ok: 1 },
      Authorization: 'Bearer x', signature: 'sig',
    }) as Record<string, any>;
    expect(out.keyHint).toBe('a1b2');
    expect(out.apiKey).toBe('[redacted]');
    expect(out.apiSecret).toBe('[redacted]');
    expect(out.nested).toEqual({ password: '[redacted]', token: '[redacted]', ok: 1 });
    expect(out.Authorization).toBe('[redacted]');
    expect(out.signature).toBe('[redacted]');
  });
  it('bounds long strings, deep nesting and long arrays', () => {
    expect((sanitizeDetail('x'.repeat(500)) as string).length).toBeLessThanOrEqual(301);
    expect(sanitizeDetail({ a: { b: { c: { d: 1 } } } })).toEqual({ a: { b: { c: '[truncated]' } } });
    expect((sanitizeDetail(Array.from({ length: 50 }, (_, i) => i)) as unknown[]).length).toBe(20);
  });
  it('maps undefined to null and never throws on odd values', () => {
    expect(sanitizeDetail(undefined)).toBeNull();
    expect(() => sanitizeDetail({ f: () => 1, b: BigInt(1), s: Symbol('x') })).not.toThrow();
  });
});

describe('maskIp', () => {
  it('masks the last IPv4 octet and the tail of IPv6', () => {
    expect(maskIp('203.0.113.9')).toBe('203.0.113.x');
    expect(maskIp('2001:db8:85a3:0:0:8a2e:370:7334')).toBe('2001:db8:85a3:…');
    expect(maskIp(null)).toBeNull();
    expect(maskIp('weird')).toBe('x');
  });
});

describe('AuditService', () => {
  it('records a sanitised entry', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await new AuditService(db as never).record({
      ip: '203.0.113.9', action: 'settings.exchange.connect', outcome: 'ok', detail: { apiSecret: 'SECRET', keyHint: 'ab12' },
    });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_audit_log/);
    expect(params[0]).toBe('203.0.113.9');
    expect(JSON.stringify(params)).not.toContain('SECRET');
    expect(params[3]).toContain('ab12');
  });
  it('never throws when the write fails', async () => {
    const db = { query: jest.fn().mockRejectedValue(new Error('down')) };
    await expect(new AuditService(db as never).record({ action: 'x', outcome: 'error' })).resolves.toBeUndefined();
  });
  it('lists recent entries with masked IPs, newest first', async () => {
    const db = {
      query: jest.fn().mockResolvedValue({
        rows: [{ id: '2', at: '2026-10-03T10:00:00Z', ip: '203.0.113.9', action: 'settings.exchange.connect', outcome: 'ok', detail: { keyHint: 'ab12' } }],
      }),
    };
    const rows = await new AuditService(db as never).recent(20, 'settings.');
    expect(db.query.mock.calls[0][1]).toEqual(['settings.%', 20]);
    expect(rows).toEqual([
      { id: 2, at: '2026-10-03T10:00:00.000Z', ip: '203.0.113.x', action: 'settings.exchange.connect', outcome: 'ok', detail: { keyHint: 'ab12' } },
    ]);
  });
  it('returns an empty list when the database is down', async () => {
    const db = { query: jest.fn().mockResolvedValue(null) };
    expect(await new AuditService(db as never).recent()).toEqual([]);
  });
});
