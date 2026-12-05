// SSRF guard (I14). `check` is synchronous (scheme, userinfo, WHATWG-normalised host, IP literals, allow-list);
// `checkResolved` adds a DNS lookup (all addresses must be allowed). J12 reuses `isBlockedIp` at connect time.
import { BlockList, isIP } from 'node:net';
import dns from 'node:dns/promises';

// Two lists: Node matches an IPv4 address against IPv6 rules as v4-mapped, so a v4 address would hit ::ffff:0:0/96.
const bl4 = new BlockList();
const bl6 = new BlockList();
const v4: [string, number][] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT (also 100.100.100.200 metadata)
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
];
for (const [a, p] of v4) bl4.addSubnet(a, p, 'ipv4');
const v6: [string, number][] = [
  ['::', 96], // unspecified, loopback, v4-compatible
  ['::ffff:0:0', 96], // v4-mapped
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // local-use NAT64
  ['100::', 64], // discard
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['fc00::', 7], // unique local (incl. fd00:ec2::254)
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local
  ['ff00::', 8], // multicast
];
for (const [a, p] of v6) bl6.addSubnet(a, p, 'ipv6');

/** True for any reserved, private, loopback, link-local or metadata address. Unparseable input is blocked. */
export function isBlockedIp(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '').split('%')[0];
  const fam = isIP(bare);
  if (!fam) return true;
  return fam === 4 ? bl4.check(bare, 'ipv4') : bl6.check(bare, 'ipv6');
}

export const normalizeHost = (h: string): string => h.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

export type CheckResult = { ok: true; host: string; literal: boolean; allowed: boolean } | { ok: false; reason: string };

export function check(url: string, allowList: readonly string[]): CheckResult {
  if (typeof url !== 'string' || url.length === 0 || url.length > 2048) return { ok: false, reason: 'bad url' };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reason: 'bad url' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  if (u.username !== '' || u.password !== '') return { ok: false, reason: 'userinfo' };
  const host = normalizeHost(u.hostname);
  if (!host) return { ok: false, reason: 'no host' };
  const literal = isIP(host) !== 0;
  if (allowList.some((a) => normalizeHost(a) === host)) return { ok: true, host, literal, allowed: true };
  if (literal) return isBlockedIp(host) ? { ok: false, reason: 'blocked address' } : { ok: true, host, literal, allowed: false };
  if (host === 'localhost' || host.endsWith('.localhost')) return { ok: false, reason: 'blocked host' };
  return { ok: true, host, literal, allowed: false };
}

type Lookup = (host: string) => Promise<{ address: string }[]>;
const defaultLookup: Lookup = (h) => dns.lookup(h, { all: true });

/** `check`, then resolve a non-allow-listed name: any blocked address rejects. Unresolvable names are accepted (D37). */
export async function checkResolved(url: string, allowList: readonly string[], lookup: Lookup = defaultLookup, timeoutMs = 3000): Promise<CheckResult> {
  const r = check(url, allowList);
  if (!r.ok || r.literal || r.allowed) return r;
  let addrs: { address: string }[] = [];
  try {
    let t: NodeJS.Timeout;
    const timeout = new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error('timeout')), timeoutMs)));
    try {
      addrs = await Promise.race([lookup(r.host), timeout]);
    } finally {
      clearTimeout(t!);
    }
  } catch {
    return r;
  }
  if (addrs.some((a) => isBlockedIp(a.address))) return { ok: false, reason: 'resolves to blocked address' };
  return r;
}
