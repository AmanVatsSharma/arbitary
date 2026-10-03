import { clientIp } from './client-ip';

describe('clientIp', () => {
  it('prefers X-Real-IP (nginx overwrites it with $remote_addr)', () => {
    expect(clientIp({ headers: { 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '1.1.1.1' } })).toBe('203.0.113.9');
  });
  it('uses the LAST X-Forwarded-For entry, which our proxy appended (the first can be spoofed)', () => {
    expect(clientIp({ headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' } })).toBe('203.0.113.9');
  });
  it('handles array-valued headers', () => {
    expect(clientIp({ headers: { 'x-real-ip': ['203.0.113.9'] } })).toBe('203.0.113.9');
  });
  it('falls back to req.ip then the socket address', () => {
    expect(clientIp({ headers: {}, ip: '127.0.0.1' })).toBe('127.0.0.1');
    expect(clientIp({ headers: {}, socket: { remoteAddress: '::1' } })).toBe('::1');
  });
  it('returns null when nothing is known', () => {
    expect(clientIp({ headers: {} })).toBeNull();
  });
});
