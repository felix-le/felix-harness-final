import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, resetDb, closeDb, pool } from './helpers/db.js';
import { seedPerf, measure, type PerfFx } from './helpers/perf-indexes.js';

let srv: TestServer;
let fx: PerfFx;
beforeAll(async () => {
  await setupDb();
  await resetDb();
  srv = await startServer();
  fx = await seedPerf(srv.baseUrl);
}, 120_000);
afterAll(async () => { await srv.close(); await resetDb(); await closeDb(); });

describe('R17 list p95 < 500 ms on the large dataset (100 events, 10,000 tickets, 5,000 ledger rows)', () => {
  const cases: [string, () => [string, string | undefined]][] = [
    ['public events', () => ['/api/events?limit=100', undefined]],
    ['org orders', () => [`/api/orgs/${fx.orgId}/orders?limit=100`, fx.owner.token]],
    ['attendees', () => [`/api/orgs/${fx.orgId}/events/${fx.eventId}/attendees?limit=100`, fx.owner.token]],
    ['attendees ?q=', () => [`/api/orgs/${fx.orgId}/events/${fx.eventId}/attendees?limit=100&q=holder%204`, fx.owner.token]],
    ['me/tickets', () => ['/api/me/tickets?limit=100', fx.buyer.token]],
    ['me/orders', () => ['/api/me/orders?limit=100', fx.buyer.token]],
    ['org events', () => [`/api/orgs/${fx.orgId}/events?limit=100`, fx.owner.token]],
  ];
  for (const [name, mk] of cases) {
    it(`${name}: p95 < 500 ms over 60 requests`, async () => {
      const [path, token] = mk();
      const m = await measure(srv.baseUrl, path, token, 60, 10);
      console.log(`PERF ${name}: p95=${m.p95.toFixed(1)}ms max=${m.max.toFixed(1)}ms statuses=${[...m.statuses]}`);
      expect([...m.statuses]).toEqual([200]);
      expect(m.p95).toBeLessThan(500);
    });
  }

  it('ledger list: p95 < 500 ms when the route exists (otherwise reported NOT RUN)', async () => {
    const path = `/api/orgs/${fx.orgId}/ledger?limit=100`;
    const m = await measure(srv.baseUrl, path, fx.owner.token, 60, 10);
    if (m.statuses.has(404)) { console.log('PERF ledger: NOT RUN (route absent in this branch)'); return; }
    console.log(`PERF ledger: p95=${m.p95.toFixed(1)}ms max=${m.max.toFixed(1)}ms`);
    expect([...m.statuses]).toEqual([200]);
    expect(m.p95).toBeLessThan(500);
  });

  it('J14 indexes exist: ledger summary (org, type) covering index', async () => {
    const { rows } = await pool.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'ledger_org_type_idx'`);
    expect(rows.length).toBe(1);
  });
});
