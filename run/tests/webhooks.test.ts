import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, mkOrg, addMember } from './helpers/orgs.js';
import { mkWebhook } from './helpers/webhook-registry.js';
import { withTx } from '../api/src/db.js';
import { emit } from '../api/src/outbox-stub.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const req = (m: string, p: string, token?: string, body?: unknown) => request(srv.baseUrl, m, p, { token, body });
const isErr = (r: { status: number; body: any }, s: number, c: string) => {
  expect(r.status).toBe(s);
  expect(r.body.error.code).toBe(c);
};
async function setup() {
  const owner = await mkUser(srv.baseUrl);
  const { org } = await mkOrg(srv.baseUrl, owner.token);
  return { owner, org };
}

describe('webhook registry', () => {
  it('create 201 with secret once, list has no secret', async () => {
    const { owner, org } = await setup();
    const r = await mkWebhook(srv.baseUrl, owner.token, org.id, 'http://127.0.0.1:9/h', ['order.paid', 'order.paid', 'event.cancelled']);
    expect(r.status).toBe(201);
    expect(Object.keys(r.body.webhook).sort()).toEqual(['created_at', 'events', 'id', 'url']);
    expect(r.body.webhook.id).toMatch(/^whk_[A-Za-z0-9_-]{22}$/);
    expect(r.body.webhook.events).toEqual(['order.paid', 'event.cancelled']);
    expect(r.body.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    const list = await req('GET', `/api/orgs/${org.id}/webhooks`, owner.token);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.text).not.toContain(r.body.secret);
    expect(list.text).not.toContain('secret');
  });
  it('allow-listed host (any case) accepted; blocked addresses and bad input 400', async () => {
    const { owner, org } = await setup();
    expect((await mkWebhook(srv.baseUrl, owner.token, org.id, 'http://LOCALHOST:9/x')).status).toBe(201);
    for (const u of ['http://10.0.0.1/', 'http://169.254.169.254/', 'http://[::1]/', 'http://0x7f.2/', 'http://2130706434/', 'http://[::ffff:10.0.0.1]/', 'ftp://example.com/', 'file:///etc/passwd', 'http://u:p@example.com/', 'nope', 'http://100.64.0.1/', 'http://a.localhost/'])
      isErr(await mkWebhook(srv.baseUrl, owner.token, org.id, u), 400, 'validation_error');
    isErr(await mkWebhook(srv.baseUrl, owner.token, org.id, 'http://127.0.0.1/' + 'a'.repeat(2048)), 400, 'validation_error');
  });
  it('bad events 400: empty, unknown, wrong type, missing; unknown fields ignored', async () => {
    const { owner, org } = await setup();
    const url = 'http://127.0.0.1:9/h';
    for (const events of [[], ['nope'], ['order.paid', 'nope'], 'order.paid', [1], undefined])
      isErr(await req('POST', `/api/orgs/${org.id}/webhooks`, owner.token, { url, events }), 400, 'validation_error');
    isErr(await req('POST', `/api/orgs/${org.id}/webhooks`, owner.token, { events: ['order.paid'] }), 400, 'validation_error');
    isErr(await req('POST', `/api/orgs/${org.id}/webhooks`, owner.token, 'not json'), 400, 'validation_error');
    const all = ['order.paid', 'order.refunded', 'ticket.checked_in', 'waitlist.promoted', 'event.cancelled'];
    expect((await mkWebhook(srv.baseUrl, owner.token, org.id, url, all)).status).toBe(201);
  });
  it('auth and roles: 401, staff 403, non-member 404, malformed id 404, 404 before 400', async () => {
    const { owner, org } = await setup();
    const staff = await mkUser(srv.baseUrl);
    await addMember(srv.baseUrl, owner.token, org.id, staff.email, 'staff');
    const out = await mkUser(srv.baseUrl);
    const w = await mkWebhook(srv.baseUrl, owner.token, org.id);
    isErr(await req('POST', `/api/orgs/${org.id}/webhooks`, undefined, {}), 401, 'unauthenticated');
    isErr(await req('GET', `/api/orgs/${org.id}/webhooks`), 401, 'unauthenticated');
    for (const [m, p] of [['POST', ''], ['GET', ''], ['DELETE', `/${w.body.webhook.id}`], ['GET', `/${w.body.webhook.id}/deliveries`]]) {
      isErr(await req(m, `/api/orgs/${org.id}/webhooks${p}`, staff.token, {}), 403, 'forbidden');
      isErr(await req(m, `/api/orgs/${org.id}/webhooks${p}`, out.token, {}), 404, 'not_found');
    }
    isErr(await req('GET', `/api/orgs/org_nope/webhooks`, owner.token), 404, 'not_found');
    isErr(await req('POST', `/api/orgs/${org.id}/webhooks`, out.token, { bad: 1 }), 404, 'not_found');
    isErr(await req('POST', `/api/orgs/${org.id}/webhooks`, staff.token, { bad: 1 }), 403, 'forbidden');
  });
  it('tenant isolation: other org owner cannot see, list or delete', async () => {
    const a = await setup();
    const b = await setup();
    const w = await mkWebhook(srv.baseUrl, a.owner.token, a.org.id);
    isErr(await req('DELETE', `/api/orgs/${b.org.id}/webhooks/${w.body.webhook.id}`, b.owner.token), 404, 'not_found');
    isErr(await req('GET', `/api/orgs/${b.org.id}/webhooks/${w.body.webhook.id}/deliveries`, b.owner.token), 404, 'not_found');
    expect((await req('GET', `/api/orgs/${b.org.id}/webhooks`, b.owner.token)).body.items).toHaveLength(0);
    expect((await req('GET', `/api/orgs/${a.org.id}/webhooks`, a.owner.token)).body.items).toHaveLength(1);
  });
  it('delete 204, then 404; deliveries list empty page; pagination', async () => {
    const { owner, org } = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await mkWebhook(srv.baseUrl, owner.token, org.id)).body.webhook.id);
    const p1 = await req('GET', `/api/orgs/${org.id}/webhooks?limit=2`, owner.token);
    expect(p1.body.items.map((x: any) => x.id)).toEqual(ids.slice(0, 2));
    const p2 = await req('GET', `/api/orgs/${org.id}/webhooks?limit=2&cursor=${p1.body.next_cursor}`, owner.token);
    expect(p2.body.items.map((x: any) => x.id)).toEqual([ids[2]]);
    expect(p2.body.next_cursor).toBeNull();
    const d = await req('GET', `/api/orgs/${org.id}/webhooks/${ids[0]}/deliveries`, owner.token);
    expect(d.status).toBe(200);
    expect(d.body.items).toEqual([]);
    expect((await req('DELETE', `/api/orgs/${org.id}/webhooks/${ids[0]}`, owner.token)).status).toBe(204);
    isErr(await req('DELETE', `/api/orgs/${org.id}/webhooks/${ids[0]}`, owner.token), 404, 'not_found');
    isErr(await req('GET', `/api/orgs/${org.id}/webhooks/${ids[0]}/deliveries`, owner.token), 404, 'not_found');
  });
});

describe('outbox emit', () => {
  const jobs = async (orgId: string, type: string) =>
    (await pool.query(`SELECT j.webhook_id, j.status, j.attempts, e.id AS event_id, e.payload FROM webhook_events e LEFT JOIN webhook_jobs j ON j.event_id = e.id WHERE e.org_id = $1 AND e.type = $2`, [orgId, type])).rows;

  it('X55: jobs only for subscribed webhooks existing at emit time; none after delete', async () => {
    const { owner, org } = await setup();
    await withTx((tx) => emit(tx, org.id, 'order.paid', { order: { id: 'o0' } })); // before any webhook
    const paid = (await mkWebhook(srv.baseUrl, owner.token, org.id, 'http://127.0.0.1:9/a', ['order.paid'])).body.webhook.id;
    const chk = (await mkWebhook(srv.baseUrl, owner.token, org.id, 'http://127.0.0.1:9/b', ['ticket.checked_in'])).body.webhook.id;
    await withTx((tx) => emit(tx, org.id, 'order.paid', { order: { id: 'o1' } }));
    const rows = (await jobs(org.id, 'order.paid')).filter((r) => r.payload.includes('"o1"'));
    expect(rows.map((r) => r.webhook_id)).toEqual([paid]);
    expect(rows[0].status).toBe('pending');
    expect(rows[0].attempts).toBe(0);
    const early = (await jobs(org.id, 'order.paid')).filter((r) => r.payload.includes('"o0"'));
    expect(early).toHaveLength(1);
    expect(early[0].webhook_id).toBeNull(); // event row exists, no job
    await withTx((tx) => emit(tx, org.id, 'ticket.checked_in', { ticket: { id: 't1' } }));
    expect((await jobs(org.id, 'ticket.checked_in')).map((r) => r.webhook_id)).toEqual([chk]);
    await req('DELETE', `/api/orgs/${org.id}/webhooks/${paid}`, owner.token);
    expect((await pool.query(`SELECT 1 FROM webhook_jobs WHERE webhook_id = $1`, [paid])).rowCount).toBe(0); // pending jobs dropped
    await withTx((tx) => emit(tx, org.id, 'order.paid', { order: { id: 'o2' } }));
    expect((await jobs(org.id, 'order.paid')).filter((r) => r.payload.includes('"o2"'))[0].webhook_id).toBeNull();
  });
  it('other orgs webhooks get no job', async () => {
    const a = await setup();
    const b = await setup();
    await mkWebhook(srv.baseUrl, b.owner.token, b.org.id);
    await withTx((tx) => emit(tx, a.org.id, 'order.paid', { order: { id: 'x' } }));
    expect((await jobs(a.org.id, 'order.paid')).every((r) => r.webhook_id === null)).toBe(true);
    expect((await pool.query(`SELECT 1 FROM webhook_jobs j JOIN webhooks w ON w.id = j.webhook_id WHERE w.org_id = $1`, [b.org.id])).rowCount).toBe(0);
  });
  it('payload shape, id matches event row, ticket code stripped; rollback leaves nothing', async () => {
    const { owner, org } = await setup();
    await mkWebhook(srv.baseUrl, owner.token, org.id, 'http://127.0.0.1:9/a', ['order.paid', 'ticket.checked_in']);
    await withTx((tx) => emit(tx, org.id, 'order.paid', { order: { id: 'o' }, tickets: [{ id: 't', code: 'SECRETCODE' }] }));
    await withTx((tx) => emit(tx, org.id, 'ticket.checked_in', { ticket: { id: 't', code: 'SECRETCODE' } }));
    for (const type of ['order.paid', 'ticket.checked_in']) {
      const [r] = await jobs(org.id, type);
      const p = JSON.parse(r.payload);
      expect(Object.keys(p).sort()).toEqual(['created_at', 'data', 'id', 'type']);
      expect(p.id).toBe(r.event_id);
      expect(p.type).toBe(type);
      expect(r.payload).not.toContain('SECRETCODE');
    }
    await expect(withTx(async (tx) => { await emit(tx, org.id, 'event.cancelled', { event: {} }); throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await jobs(org.id, 'event.cancelled')).toHaveLength(0);
  });
  it('one job per (event, webhook): two subscribed webhooks, two jobs, no duplicates', async () => {
    const { owner, org } = await setup();
    await mkWebhook(srv.baseUrl, owner.token, org.id);
    await mkWebhook(srv.baseUrl, owner.token, org.id);
    await withTx((tx) => emit(tx, org.id, 'order.paid', { order: {} }));
    const rows = await jobs(org.id, 'order.paid');
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.webhook_id)).size).toBe(2);
  });
});
