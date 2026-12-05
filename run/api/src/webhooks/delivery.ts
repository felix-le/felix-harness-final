// One webhook POST attempt (I13, I14). node:http(s).request only: no fetch, redirects are never followed.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import { createHmac } from 'node:crypto';
import { check, isBlockedIp } from './ssrf.js';
import { config } from '../config.js';

export type Attempt = { ok: boolean; statusCode: number | null; error: string | null };
export const DEADLINE_MS = 5000; // connect + request + response headers, total
export const MAX_ATTEMPTS = 5;

/** Wait after failed attempt n (1-based): base * 2^(n-1) seconds. */
export const backoffSeconds = (n: number, base: number): number => base * 2 ** (n - 1);

export const sign = (secret: string, ts: string, raw: Buffer | string): string =>
  'sha256=' + createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex');

/** DNS lookup used at connect time: every address must be allowed, and the connection uses exactly these addresses. */
function guardedLookup(allowed: boolean) {
  return (hostname: string, options: any, cb: (...a: any[]) => void) => {
    dns.lookup(hostname, { all: true }, (err, addrs) => {
      if (err) return cb(err);
      if (!allowed && addrs.some((a) => isBlockedIp(a.address))) return cb(new Error('blocked address'));
      if (options?.all) return cb(null, addrs);
      cb(null, addrs[0].address, addrs[0].family);
    });
  };
}

export function deliver(url: string, secret: string, rawBody: string, allowList: readonly string[] = config.webhookAllowedHosts): Promise<Attempt> {
  return new Promise((resolve) => {
    const chk = check(url, allowList);
    if (!chk.ok) return resolve({ ok: false, statusCode: null, error: `blocked: ${chk.reason}` });
    const u = new URL(url);
    const body = Buffer.from(rawBody, 'utf8');
    const ts = String(Math.floor(Date.now() / 1000));
    let done = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (a: Attempt, req?: http.ClientRequest) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      req?.destroy();
      resolve(a);
    };
    const mod = u.protocol === 'https:' ? https : http;
    let req: http.ClientRequest;
    try {
      req = mod.request(
        {
          method: 'POST',
          hostname: chk.host,
          port: u.port || undefined,
          path: u.pathname + u.search,
          agent: false,
          lookup: guardedLookup(chk.allowed) as any,
          headers: {
            'content-type': 'application/json',
            'content-length': String(body.length),
            'x-gatehouse-timestamp': ts,
            'x-gatehouse-signature': sign(secret, ts, body),
          },
        },
        (res) => {
          const code = res.statusCode ?? 0;
          const ok = code >= 200 && code < 300;
          res.resume();
          finish({ ok, statusCode: code, error: ok ? null : `http ${code}` }, req);
        },
      );
    } catch (e: any) {
      return resolve({ ok: false, statusCode: null, error: String(e?.message ?? e).slice(0, 200) });
    }
    timer = setTimeout(() => finish({ ok: false, statusCode: null, error: 'timeout' }, req), DEADLINE_MS);
    req.on('error', (e) => finish({ ok: false, statusCode: null, error: String(e?.message ?? e).slice(0, 200) }, req));
    req.end(body);
  });
}
