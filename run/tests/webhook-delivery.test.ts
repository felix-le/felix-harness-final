import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, resetDb, closeDb, pool } from './helpers/db.js';
import { startReceiver, seed, fire, deliveries, waitFor, sign, type Receiver } from './helpers/webhook-delivery.js';
import { config } from '../api/src/config.js';
import { startWorker, claimDue, type WorkerHandle } from '../api/src/webhooks/worker.js';
import { backoffSeconds } from '../api/src/webhooks/delivery.js';

let srv: TestServer;
const workers: WorkerHandle[] = [];
const receivers: Receiver[] = [];
const origBase = config.webhookRetryBaseSeconds;
const origAllowed = [...config.webhookAllowedHosts];
const worker = (ms = 100) => {
  const w = startWorker(ms);
  workers.push(w);
  return w;
};
const recv = async (h?: Parameters<typeof startReceiver>[0]) => {
  const r = await startReceiver(h);
  receivers.push(r);
  return r;
};

beforeAll(async () => {
  await setupDb();
  await resetDb();
  srv = await startServer();
});
afterEach(async () => {
  while (workers.length) workers.pop()!.stop();
  while (receivers.length) await receivers.pop()!.close();
  config.webhookRetryBaseSeconds = origBase;
  config.webhookAllowedHosts.splice(0, config.webhookAllowedHosts.length, ...origAllowed);
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});

describe('webhook delivery', () => {
  it('X48 allow-listed host delivers once with JSON body and headers', async () => {
    const r = await recv();
    const s = await seed(srv.baseUrl, r.url.replace('127.0.0.1', 'LOCALHOST'));
    config.webhookAllowedHosts.push('localhost');
    worker();
    await fire(s.org.id);
    expect(await waitFor(() => r.hits.length >= 1, 5000)).toBe(true);
    const h = r.hits[0];
    expect(h.headers['content-type']).toContain('application/json');
    expect(h.headers['x-gatehouse-timestamp']).toMatch(/^\d{10}$/);
    const body = JSON.parse(h.raw.toString());
    expect(Object.keys(body).sort()).toEqual(['created_at', 'data', 'id', 'type']);
    expect(body.type).toBe('order.paid');
    expect(await waitFor(async () => (await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id)).length === 1, 3000)).toBe(true);
    const d = await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id);
    expect(d[0]).toMatchObject({ attempt: 1, status_code: 200, event_id: body.id });
    await new Promise((x) => setTimeout(x, 500));
    expect(r.hits.length).toBe(1);
  });

  it('X49 delivery-time check blocks IP literals: no connect, status_code null', async () => {
    const r = await recv();
    const s = await seed(srv.baseUrl, r.url);
    // registered while allowed, then removed from the allow-list
    config.webhookAllowedHosts.splice(0, config.webhookAllowedHosts.length);
    const s2 = await seed(srv.baseUrl, 'http://127.0.0.1:1/x');
    expect(s2.webhook).toBeUndefined(); // registration refuses it now (400)
    worker();
    await fire(s.org.id);
    expect(await waitFor(async () => (await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id)).length >= 1, 3000)).toBe(true);
    expect(r.hits.length).toBe(0);
    const d = await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id);
    expect(d[0].status_code).toBeNull();
    // row inserted by SQL with a private literal
    config.webhookAllowedHosts.push(...origAllowed);
    const s3 = await seed(srv.baseUrl, r.url);
    await pool.query(`UPDATE webhooks SET url = 'http://10.255.255.1:81/x' WHERE id = $1`, [s3.webhook.id]);
    const t0 = Date.now();
    await fire(s3.org.id);
    expect(await waitFor(async () => (await deliveries(srv.baseUrl, s3.owner.token, s3.org.id, s3.webhook.id)).length >= 1, 3000)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2500);
    expect((await deliveries(srv.baseUrl, s3.owner.token, s3.org.id, s3.webhook.id))[0].status_code).toBeNull();
  });

  it('X50 redirect is a failure, never followed, retried with the same id', async () => {
    const target = await recv();
    const r = await recv((_q, res) => res.writeHead(302, { location: target.url }).end());
    const s = await seed(srv.baseUrl, r.url);
    config.webhookRetryBaseSeconds = 1;
    worker();
    await fire(s.org.id);
    expect(await waitFor(() => r.hits.length >= 2, 6000)).toBe(true);
    expect(target.hits.length).toBe(0);
    expect(JSON.parse(r.hits[0].raw.toString()).id).toBe(JSON.parse(r.hits[1].raw.toString()).id);
    const d = await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id);
    expect(d[0]).toMatchObject({ attempt: 1, status_code: 302 });
  });

  it('X51 signature is HMAC over ts + "." + raw body; tampering fails', async () => {
    const r = await recv();
    const s = await seed(srv.baseUrl, r.url);
    const other = await seed(srv.baseUrl, r.url);
    worker();
    await fire(s.org.id);
    expect(await waitFor(() => r.hits.length >= 1, 5000)).toBe(true);
    const h = r.hits[0];
    const sig = h.headers['x-gatehouse-signature'] as string;
    const ts = h.headers['x-gatehouse-timestamp'] as string;
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(sig).toBe(sign(s.secret, ts, h.raw));
    expect(sig).not.toBe(sign(s.secret, ts, h.raw.toString() + ' '));
    expect(sig).not.toBe(sign(s.secret, String(Number(ts) + 1), h.raw));
    expect(sig).not.toBe(sign(other.secret, ts, h.raw));
  });

  it('X52 backoff base x 2^(n-1); 5 attempts on always-500', async () => {
    expect([1, 2, 3, 4].map((n) => backoffSeconds(n, 2))).toEqual([2, 4, 8, 16]);
    expect([1, 2, 3, 4].map((n) => backoffSeconds(n, 1))).toEqual([1, 2, 4, 8]);
    const r = await recv((_q, res) => res.writeHead(500).end());
    const s = await seed(srv.baseUrl, r.url);
    config.webhookRetryBaseSeconds = 1;
    worker();
    await fire(s.org.id);
    expect(await waitFor(() => r.hits.length >= 5, 25000)).toBe(true);
    await new Promise((x) => setTimeout(x, 1500));
    expect(r.hits.length).toBe(5);
    const gaps = [1, 2, 3, 4].map((i) => (r.hits[i].at - r.hits[i - 1].at) / 1000);
    [1, 2, 4, 8].forEach((e, i) => expect(Math.abs(gaps[i] - e)).toBeLessThan(0.6));
    const d = await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id);
    expect(d.map((x) => x.attempt)).toEqual([1, 2, 3, 4, 5]);
    const { rows } = await pool.query(`SELECT status, attempts FROM webhook_jobs WHERE webhook_id = $1`, [s.webhook.id]);
    expect(rows[0]).toEqual({ status: 'failed', attempts: 5 });
  }, 40000);

  it('X52 stops retrying after success on try 3', async () => {
    const r = await recv((_q, res, n) => res.writeHead(n < 3 ? 500 : 200).end());
    const s = await seed(srv.baseUrl, r.url);
    config.webhookRetryBaseSeconds = 1;
    worker();
    await fire(s.org.id);
    expect(await waitFor(() => r.hits.length >= 3, 10000)).toBe(true);
    await new Promise((x) => setTimeout(x, 1500));
    expect(r.hits.length).toBe(3);
    const { rows } = await pool.query(`SELECT status FROM webhook_jobs WHERE webhook_id = $1`, [s.webhook.id]);
    expect(rows[0].status).toBe('delivered');
  }, 20000);

  it('X53 5 s total deadline (silent receiver), trigger stays fast', async () => {
    const r = await recv(() => {});
    const s = await seed(srv.baseUrl, r.url);
    worker();
    const t0 = Date.now();
    await fire(s.org.id);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(await waitFor(async () => (await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id)).length >= 1, 8000)).toBe(true);
    const el = Date.now() - r.hits[0].at;
    expect(el).toBeGreaterThan(4500);
    expect(el).toBeLessThan(6500);
    expect((await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id))[0].status_code).toBeNull();
  }, 20000);

  it('X54 two workers: one POST per attempt; lease survives a crashed claim', async () => {
    const r = await recv();
    const s = await seed(srv.baseUrl, r.url);
    for (let i = 0; i < 5; i++) await fire(s.org.id);
    worker(50);
    worker(50);
    expect(await waitFor(() => r.hits.length >= 5, 8000)).toBe(true);
    await new Promise((x) => setTimeout(x, 800));
    expect(r.hits.length).toBe(5);
    expect(new Set(r.hits.map((h) => JSON.parse(h.raw.toString()).id)).size).toBe(5);
    // restart: claimed by a worker that dies before delivering
    const r2 = await recv();
    const s2 = await seed(srv.baseUrl, r2.url);
    await fire(s2.org.id);
    const claimed = await claimDue(10);
    expect(claimed.length).toBeGreaterThanOrEqual(1);
    await new Promise((x) => setTimeout(x, 700));
    expect(r2.hits.length).toBe(0); // lease still held, live workers must not take it
    await pool.query(`UPDATE webhook_jobs SET lease_until = now() - interval '1 second' WHERE webhook_id = $1`, [s2.webhook.id]);
    expect(await waitFor(() => r2.hits.length >= 1, 5000)).toBe(true);
    await new Promise((x) => setTimeout(x, 600));
    expect(r2.hits.length).toBe(1);
    const { rows } = await pool.query(`SELECT status, attempts FROM webhook_jobs WHERE webhook_id = $1`, [s2.webhook.id]);
    expect(rows[0].status).toBe('delivered');
    expect(rows[0].attempts).toBeLessThanOrEqual(5);
  }, 30000);
});
