import * as dns from 'dns';
import { preferIpv4 } from './network';

describe('preferIpv4', () => {
  const original = dns.getDefaultResultOrder();
  afterAll(() => dns.setDefaultResultOrder(original));

  it('makes name lookups hand out IPv4 addresses first, so every exchange sees the one address that can be whitelisted', () => {
    dns.setDefaultResultOrder('verbatim');
    expect(dns.getDefaultResultOrder()).toBe('verbatim');
    preferIpv4();
    expect(dns.getDefaultResultOrder()).toBe('ipv4first');
  });

  it('is safe to call twice', () => {
    preferIpv4();
    preferIpv4();
    expect(dns.getDefaultResultOrder()).toBe('ipv4first');
  });
});
