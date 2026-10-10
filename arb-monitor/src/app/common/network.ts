import * as dns from 'dns';

/**
 * Prefer IPv4 for every outbound connection.
 *
 * Exchange API keys are restricted to the server's IP address, and an IPv4 whitelist is what every one of the four
 * exchanges supports. The production host also has a working IPv6 address, and Node 20 uses it for hosts that publish
 * AAAA records (KuCoin and OKX did, so their signed calls would have left from an address nobody whitelisted).
 * With IPv4 first, all four exchanges see the one IPv4 address.
 */
export function preferIpv4(): void {
  dns.setDefaultResultOrder('ipv4first');
}
