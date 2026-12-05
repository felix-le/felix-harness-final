import { describe, it, expect } from 'vitest';
import { check, checkResolved, isBlockedIp } from '../api/src/webhooks/ssrf.js';

const blocked = (u: string, allow: string[] = []) => expect(check(u, allow).ok, u).toBe(false);
const ok = (u: string, allow: string[] = []) => expect(check(u, allow).ok, u).toBe(true);

describe('ssrf check', () => {
  it('rejects bad scheme, userinfo, garbage, too long', () => {
    for (const u of ['ftp://example.com/', 'file:///etc/passwd', 'gopher://example.com', 'javascript:alert(1)', 'example.com', '', 'http://', 'http://user:pw@example.com/', 'http://user@example.com/'])
      blocked(u);
    blocked('http://example.com/' + 'a'.repeat(2048));
  });
  it('rejects every reserved IPv4 range', () => {
    for (const ip of ['0.0.0.0', '0.1.2.3', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.100.100.200', '100.127.255.255', '127.0.0.1', '127.255.255.254', '169.254.169.254', '169.254.0.1',
      '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.0.2.1', '192.88.99.1', '192.168.1.1', '198.18.0.1', '198.19.255.255', '198.51.100.1', '203.0.113.1', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255'])
      blocked(`http://${ip}/`);
  });
  it('allows public IPv4 next to reserved ranges', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1', '169.253.0.1', '192.169.0.1', '198.17.0.1', '198.20.0.1', '11.0.0.1'])
      ok(`http://${ip}/`);
  });
  it('rejects IP encodings (hex, octal, decimal, short, mixed)', () => {
    for (const h of ['0x7f.1', '2130706433', '0x7f000001', '017700000001', '0177.0.0.1', '127.1', '127.0.1', '0', '0x0', '0.0.0.0', '3232235521', '0xa9fea9fe', '2852039166', '167772161', '0xA.0.0.1', '127.0.0.1.'])
      blocked(`http://${h}/`);
  });
  it('rejects every reserved IPv6 range and v4-embedding forms', () => {
    for (const ip of ['::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:8.8.8.8', '0:0:0:0:0:ffff:7f00:1', '64:ff9b::7f00:1', '64:ff9b::a00:1', '64:ff9b:1::1', '2002:7f00:1::1', '2002:a9fe:a9fe::1',
      'fc00::1', 'fd00:ec2::254', 'fdff::1', 'fe80::1', 'febf::1', 'fec0::1', 'ff02::1', '2001::1', '2001:db8::1', '100::1', '::127.0.0.1'])
      blocked(`http://[${ip}]/`);
  });
  it('allows a public IPv6', () => ok('http://[2606:4700:4700::1111]/'));
  it('rejects localhost names, trailing dot, case', () => {
    for (const h of ['localhost', 'LOCALHOST', 'localhost.', 'a.localhost', 'x.LOCALHOST.']) blocked(`http://${h}/`);
    ok('http://example.com/');
    ok('https://example.com:8443/path?q=1');
  });
  it('isBlockedIp blocks unparseable input', () => {
    expect(isBlockedIp('nope')).toBe(true);
    expect(isBlockedIp('8.8.8.8')).toBe(false);
  });
  it('allow-list: exact hostname, case-insensitive, not suffix or prefix', () => {
    ok('http://127.0.0.1:9/', ['127.0.0.1']);
    ok('http://LocalHost:9/', ['localhost']);
    ok('http://localhost/', ['LOCALHOST']);
    ok('http://[::1]:9/', ['[::1]']);
    ok('http://[::1]:9/', ['::1']);
    ok('http://0x7f.1/', ['127.0.0.1']); // normalised before matching
    blocked('http://a.localhost/', ['localhost']);
    blocked('http://localhost.evil.test.localhost/', ['localhost']);
    blocked('http://127.0.0.2/', ['127.0.0.1']);
    blocked('http://10.0.0.1/', ['localhost']);
    // the allow-list never lifts scheme or userinfo rules
    blocked('ftp://localhost/', ['localhost']);
    blocked('http://u:p@localhost/', ['localhost']);
  });
  it('allow-listed host with a trailing dot or in other case still matches only the exact host', () => {
    ok('http://Example.COM/', ['example.com']);
    blocked('http://evilexample.com.localhost/', ['example.com']);
  });
});

describe('ssrf checkResolved (DNS)', () => {
  const lk = (...a: string[]) => async () => a.map((address) => ({ address }));
  it('rejects a name that resolves to a blocked address, even when another is public', async () => {
    expect((await checkResolved('http://rebind.test/', [], lk('10.0.0.5'))).ok).toBe(false);
    expect((await checkResolved('http://rebind.test/', [], lk('8.8.8.8', '127.0.0.1'))).ok).toBe(false);
    expect((await checkResolved('http://rebind.test/', [], lk('::ffff:7f00:1'))).ok).toBe(false);
  });
  it('accepts a public name and an unresolvable name (D37)', async () => {
    expect((await checkResolved('http://pub.test/', [], lk('8.8.8.8'))).ok).toBe(true);
    expect((await checkResolved('http://nx.test/', [], async () => { throw new Error('ENOTFOUND'); })).ok).toBe(true);
  });
  it('allow-listed host skips DNS', async () => {
    expect((await checkResolved('http://Internal.test/', ['internal.test'], lk('10.0.0.5'))).ok).toBe(true);
  });
});
