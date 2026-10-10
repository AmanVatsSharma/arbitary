import { ServerIpService } from './server-ip.service';

const ok = (ip: string) => ({ ok: true, status: 200, json: async () => ({ ip }) }) as unknown as Response;
const bad = (status: number) => ({ ok: false, status, json: async () => ({}) }) as unknown as Response;

function make(over: { fetchFn?: jest.Mock; env?: string | undefined; t?: { now: number } } = {}) {
  const clock = over.t ?? { now: 1_000_000 };
  const fetchFn = over.fetchFn ?? jest.fn().mockResolvedValue(ok('145.223.22.72'));
  const service = new ServerIpService({ fetchFn: fetchFn as unknown as typeof fetch, now: () => clock.now, configured: over.env });
  return { service, fetchFn, clock };
}

describe('ServerIpService', () => {
  it('asks a public what-is-my-IPv4 service and returns the address the exchanges will see', async () => {
    const { service, fetchFn } = make();
    const r = await service.get();
    expect(r).toMatchObject({ ipv4: '145.223.22.72', source: 'lookup', error: null });
    expect(typeof r.checkedAt).toBe('string');
    expect(String(fetchFn.mock.calls[0][0])).toMatch(/^https:\/\/api\.ipify\.org\//);
  });

  it('caches the answer for an hour, then asks again', async () => {
    const { service, fetchFn, clock } = make();
    await service.get();
    clock.now += 59 * 60_000;
    await service.get();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    clock.now += 2 * 60_000;
    await service.get();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('shares one lookup between simultaneous callers', async () => {
    const { service, fetchFn } = make();
    await Promise.all([service.get(), service.get(), service.get()]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('uses the configured address without asking anyone, when it is a valid IPv4', async () => {
    const { service, fetchFn } = make({ env: ' 203.0.113.7 ' });
    expect(await service.get()).toMatchObject({ ipv4: '203.0.113.7', source: 'configured', error: null });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('ignores a configured value that is not an IPv4 address and falls back to the lookup', async () => {
    const { service, fetchFn } = make({ env: 'not-an-ip' });
    expect((await service.get()).source).toBe('lookup');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('never returns something that is not an IPv4 address (an IPv6 answer or junk is an error, not a value)', async () => {
    for (const junk of ['2a02:4780:12:de99::1', '999.1.1.1', '<html>', '']) {
      const { service } = make({ fetchFn: jest.fn().mockResolvedValue(ok(junk)) });
      const r = await service.get();
      expect(r.ipv4).toBeNull();
      expect(r.error).toMatch(/IPv4/);
    }
  });

  it('keeps the last good address when a refresh fails, and says when it was checked', async () => {
    const fetchFn = jest.fn().mockResolvedValueOnce(ok('145.223.22.72')).mockResolvedValue(bad(503));
    const { service, clock } = make({ fetchFn });
    const first = await service.get();
    clock.now += 61 * 60_000;
    const second = await service.get();
    expect(second.ipv4).toBe('145.223.22.72');
    expect(second.checkedAt).toBe(first.checkedAt);
    expect(second.error).toMatch(/503/);
  });

  it('reports a failure with no address and retries after a minute, not on every request', async () => {
    const fetchFn = jest.fn().mockRejectedValue(new Error('network down'));
    const { service, clock } = make({ fetchFn });
    const r = await service.get();
    expect(r).toMatchObject({ ipv4: null, source: null });
    expect(r.error).toMatch(/network down/);
    await service.get();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    clock.now += 61_000;
    await service.get();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
