// J29: X52 "expected 9 to be 5" investigation. One event x one webhook against a failing receiver must give
// exactly 5 POSTs and 5 delivery rows, even with several worker loops and a lease that expires mid-POST.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, resetDb, closeDb, pool } from './helpers/db.js';
import { startReceiver, seed, fire, deliveries, waitFor, type Receiver } from './helpers/webhook-delivery.js';
import { config } from '../api/src/config.js';
import { startWorker, type WorkerHandle } from '../api/src/webhooks/worker.js';

let srv: TestServer;
const workers: WorkerHandle[] = [];
const receivers: Receiver[] = [];
const origBase = config.webhookRetryBaseSeconds;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  await setupDb();
  await resetDb();
  srv = await startServer();
});
afterEach(async () => {
  while (workers.length) workers.pop()!.stop();
  while (receivers.length) await receivers.pop()!.close();
  config.webhookRetryBaseSeconds = origBase;
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});

describe('webhook attempt count (J29)', () => {
  it('failing receiver, 3 parallel worker loops: exactly 5 POSTs, 5 rows, attempts 1..5', async () => {
    config.webhookRetryBaseSeconds = 0.05;
    const r = await startReceiver((_q, res) => res.writeHead(500).end('no'));
    receivers.push(r);
    const s = await seed(srv.baseUrl, r.url);
    for (let i = 0; i < 3; i++) workers.push(startWorker(20));
    await fire(s.org.id);
    expect(await waitFor(async () => (await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id)).length >= 5, 8000)).toBe(true);
    await sleep(1500); // room for any extra POST
    const d = await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id);
    expect(d.map((x) => x.attempt).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(d.map((x) => x.event_id)).size).toBe(1);
    expect(r.hits.length).toBe(5);
    const jobs = await pool.query(`SELECT status, attempts FROM webhook_jobs WHERE webhook_id = $1`, [s.webhook.id]);
    expect(jobs.rows).toEqual([{ status: 'failed', attempts: 5 }]);
  }, 20000);

  it('POST outlasts the lease (lease forced to expire mid-flight): never more than 5 POSTs, one row per attempt', async () => {
    config.webhookRetryBaseSeconds = 0.05;
    const r = await startReceiver((_q, res) => setTimeout(() => res.writeHead(500).end('slow'), 800));
    receivers.push(r);
    const s = await seed(srv.baseUrl, r.url);
    for (let i = 0; i < 2; i++) workers.push(startWorker(20));
    await fire(s.org.id);
    // keep the lease expired on purpose so a second loop may re-claim while a POST is in flight
    const timer = setInterval(() => void pool.query(`UPDATE webhook_jobs SET lease_until = now() - interval '1 second' WHERE webhook_id = $1 AND status = 'pending'`, [s.webhook.id]), 50);
    try {
      expect(await waitFor(async () => (await pool.query(`SELECT 1 FROM webhook_jobs WHERE webhook_id = $1 AND status <> 'pending'`, [s.webhook.id])).rows.length === 1, 15000)).toBe(true);
    } finally {
      clearInterval(timer);
    }
    await sleep(1500);
    const d = await deliveries(srv.baseUrl, s.owner.token, s.org.id, s.webhook.id);
    const attempts = d.map((x) => x.attempt);
    expect(new Set(attempts).size).toBe(attempts.length); // one row per attempt number
    expect(attempts.length).toBeLessThanOrEqual(5);
    expect(r.hits.length).toBeLessThanOrEqual(5);
  }, 30000);
});
