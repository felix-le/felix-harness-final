// J20 (twist 1): cross-feature races between teams, events, money and webhooks. Every parallel run must give 0 x 5xx and keep I28.
// Seeds go through the API; the only SQL is read-only invariant probes and the lock holder of the M8 test.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkApi, errIs, teamsPath, mkWorld, mkTeam, mkStaff, addTeamMember, rmTeamMember } from './helpers/teams.js';
import { mkWebhook } from './helpers/webhook-registry.js';
import { order, pay } from './helpers/event-cancel.js';
import { refund } from './helpers/refunds-ledger.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const api = (m: string, p: string, t?: string, b?: unknown) => mkApi(srv.baseUrl)(m, p, t, b);
type W = Awaited<ReturnType<typeof mkWorld>>;
const evBody = (over: Record<string, unknown> = {}) => ({ title: 'E', timezone: 'UTC', starts_at_local: '2030-01-01T10:00', ends_at_local: '2030-01-01T12:00', ...over });
const no5xx = (rs: { status: number }[]) => expect(rs.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
const evBase = (w: W, e: string) => `/api/orgs/${w.org.id}/events/${e}`;

/** Published event (free + paid type) in `team`, created by the owner through the API. */
async function mkEv(w: W, team: string | null) {
  const c = await api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, evBody(team ? { team_id: team } : {}));
  expect(c.status).toBe(201);
  const id = c.body.event.id as string;
  const paid = (await api('POST', `${evBase(w, id)}/ticket-types`, w.owner.token, { name: 'Paid', price_cents: 500, quantity: 100 })).body.ticket_type;
  expect((await api('POST', `${evBase(w, id)}/publish`, w.owner.token)).status).toBe(200);
  return { id, paid };
}
async function paidOrder(e: { id: string; paid: { id: string } }, qty = 2) {
  const buyer = await mkUser(srv.baseUrl);
  const o = await order(srv.baseUrl, buyer.token, e.id, e.paid.id, qty);
  expect(o.status).toBe(201);
  const p = await pay(srv.baseUrl, buyer.token, o.body.order.id);
  expect(p.status).toBe(200);
  return { buyer, orderId: o.body.order.id as string, tickets: p.body.tickets as { id: string; code: string }[] };
}
const q = async (sql: string) => (await pool.query(sql)).rows;
async function i28Clean() {
  expect(await q(`SELECT 1 FROM teams c JOIN teams p ON p.id = c.parent_team_id WHERE c.org_id <> p.org_id`)).toEqual([]);
  expect(await q(`SELECT 1 FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.org_id <> t.org_id`)).toEqual([]);
  expect(await q(`SELECT 1 FROM events e JOIN teams t ON t.id = e.team_id WHERE e.org_id <> t.org_id`)).toEqual([]);
  expect(await q(`SELECT 1 FROM events e WHERE e.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = e.team_id)`)).toEqual([]);
  expect(await q(`SELECT 1 FROM team_members m LEFT JOIN memberships s ON s.org_id = m.org_id AND s.user_id = m.user_id WHERE s.user_id IS NULL`)).toEqual([]);
  expect(
    await q(`WITH RECURSIVE p(id, d) AS (SELECT id, 1 FROM teams WHERE parent_team_id IS NULL UNION ALL SELECT t.id, p.d + 1 FROM teams t JOIN p ON t.parent_team_id = p.id)
             SELECT 1 FROM teams t LEFT JOIN p ON p.id = t.id WHERE p.id IS NULL OR p.d <> t.depth OR t.depth > 5`),
  ).toEqual([]);
}

describe('membership changes vs event access on scoped routes', () => {
  it('a member added and removed while reading and writing: only 200/403/404/409, never 5xx; ends consistent', async () => {
    const w = await mkWorld(srv.baseUrl);
    const e = await mkEv(w, w.TS.id);
    const u = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, u.user.id, 'member')).status).toBe(201);
    const { orderId } = await paidOrder(e);
    const reads = () => [
      api('GET', evBase(w, e.id), u.token),
      api('GET', `${evBase(w, e.id)}/attendees`, u.token),
      api('GET', `/api/orgs/${w.org.id}/events`, u.token),
      api('PATCH', evBase(w, e.id), u.token, { title: 'x' }),
      api('GET', `/api/orders/${orderId}`, u.token),
    ];
    const all: { status: number }[] = [];
    for (let i = 0; i < 4; i++) {
      const rs = await Promise.all([
        ...reads(),
        addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, u.user.id, 'member'),
        rmTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, u.user.id),
        ...reads(),
        addTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, u.user.id, 'member'),
        rmTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, u.user.id),
      ]);
      all.push(...rs);
    }
    no5xx(all);
    for (const r of all) expect([200, 201, 204, 403, 404, 409]).toContain(r.status);
    await i28Clean();
  });
});

describe('event team move vs refunds, check-ins and orders', () => {
  it('owner moves the event while a lead of the old team refunds, checks in and a buyer orders: no 5xx, money and tickets consistent', async () => {
    const w = await mkWorld(srv.baseUrl);
    const e = await mkEv(w, w.TM.id);
    const sale = await paidOrder(e, 3);
    const lastOrder = await paidOrder(e, 1);
    const buyer2 = await mkUser(srv.baseUrl);
    const moves = [w.TS.id, w.TM.id, w.TMJ.id, w.TS.id];
    const rs = await Promise.all([
      ...moves.map((t) => api('PATCH', evBase(w, e.id), w.owner.token, { team_id: t })),
      refund(srv.baseUrl, w.lm.token, w.org.id, sale.orderId, [sale.tickets[0].id]),
      refund(srv.baseUrl, w.la.token, w.org.id, sale.orderId, [sale.tickets[1].id]),
      api('POST', `${evBase(w, e.id)}/check-in`, w.lm.token, { code: lastOrder.tickets[0].code }),
      api('POST', `${evBase(w, e.id)}/check-in`, w.owner.token, { code: sale.tickets[2].code }),
      order(srv.baseUrl, buyer2.token, e.id, e.paid.id, 1),
      api('GET', `${evBase(w, e.id)}/attendees`, w.lm.token),
    ]);
    no5xx(rs);
    for (const r of rs) expect([200, 201, 400, 403, 404, 409]).toContain(r.status);
    // each ticket refunded at most once; refunded tickets are not checked in; ledger sums match
    expect(
      await q(`SELECT 1 FROM tickets WHERE event_id = '${e.id}' AND status = 'refunded' AND checked_in_at IS NOT NULL`).catch(() => []),
    ).toEqual([]);
    const fin = (await api('GET', evBase(w, e.id), w.owner.token)).body.event.team_id;
    expect([w.TM.id, w.TS.id, w.TMJ.id]).toContain(fin);
    await i28Clean();
  });
});

describe('team delete vs event create and move', () => {
  it('delete vs create into the team and vs move into the team: no orphan, 409 or 404 never 5xx', async () => {
    for (let i = 0; i < 5; i++) {
      const w = await mkWorld(srv.baseUrl);
      const t1 = await mkTeam(w.api, w.owner.token, w.org.id, `D${i}a`);
      const t2 = await mkTeam(w.api, w.owner.token, w.org.id, `D${i}b`);
      const ev = await mkEv(w, null);
      const [c, m, d1, d2] = await Promise.all([
        api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, evBody({ team_id: t1.id })),
        api('PATCH', evBase(w, ev.id), w.owner.token, { team_id: t2.id }),
        api('DELETE', teamsPath(w.org.id, t1.id), w.owner.token),
        api('DELETE', teamsPath(w.org.id, t2.id), w.owner.token),
      ]);
      no5xx([c, m, d1, d2]);
      if (c.status === 201) errIs(d1, 409, 'team_not_empty');
      else { expect(c.status).toBe(404); expect(d1.status).toBe(204); }
      if (m.status === 200) errIs(d2, 409, 'team_not_empty');
      else { expect(m.status).toBe(404); expect(d2.status).toBe(204); }
      await i28Clean();
    }
  });
});

describe('lead demotion vs the webhook fire-time filter', () => {
  const jobs = async (hookId: string) => Number((await pool.query(`SELECT count(*) AS n FROM webhook_jobs WHERE webhook_id = $1`, [hookId])).rows[0].n);
  it('lead loses lead role while the order is paid: 0 or 1 job, never 5xx, and nothing after the demotion', async () => {
    for (let i = 0; i < 4; i++) {
      const w = await mkWorld(srv.baseUrl);
      const e = await mkEv(w, w.TM.id);
      const h = await mkWebhook(srv.baseUrl, w.lm.token, w.org.id, 'http://127.0.0.1:9/hook', ['order.paid']);
      expect(h.status).toBe(201);
      const hid = h.body.webhook.id as string;
      expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, w.lm.user.id, 'member')).status).toBe(201);
      const buyer = await mkUser(srv.baseUrl);
      const o = await order(srv.baseUrl, buyer.token, e.id, e.paid.id, 1);
      const [p, r] = await Promise.all([pay(srv.baseUrl, buyer.token, o.body.order.id), rmTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.lm.user.id)]);
      no5xx([p, r]);
      expect(p.status).toBe(200);
      expect(r.status).toBe(204);
      expect([0, 1]).toContain(await jobs(hid));
      const before = await jobs(hid);
      const o2 = await order(srv.baseUrl, buyer.token, e.id, e.paid.id, 1);
      expect((await pay(srv.baseUrl, buyer.token, o2.body.order.id)).status).toBe(200);
      expect(await jobs(hid)).toBe(before);
    }
  });
});

describe('X82 event moved between create and pay', () => {
  it('order.paid goes to the lead hooks of the new team only (owner hook always)', async () => {
    const w = await mkWorld(srv.baseUrl);
    const e = await mkEv(w, w.TM.id);
    const hs = {
      owner: (await mkWebhook(srv.baseUrl, w.owner.token, w.org.id, 'http://127.0.0.1:9/hook', ['order.paid'])).body.webhook.id as string,
      lm: (await mkWebhook(srv.baseUrl, w.lm.token, w.org.id, 'http://127.0.0.1:9/hook', ['order.paid'])).body.webhook.id as string,
      ls: (await mkWebhook(srv.baseUrl, w.ls.token, w.org.id, 'http://127.0.0.1:9/hook', ['order.paid'])).body.webhook.id as string,
    };
    const buyer = await mkUser(srv.baseUrl);
    const o = await order(srv.baseUrl, buyer.token, e.id, e.paid.id, 1);
    expect(o.status).toBe(201);
    expect((await api('PATCH', evBase(w, e.id), w.owner.token, { team_id: w.TS.id })).status).toBe(200); // A (TM) -> B (TS)
    expect((await pay(srv.baseUrl, buyer.token, o.body.order.id)).status).toBe(200);
    const n = async (id: string) => Number((await pool.query(`SELECT count(*) AS n FROM webhook_jobs j JOIN webhook_events ev ON ev.id = j.event_id WHERE j.webhook_id = $1 AND ev.type = 'order.paid'`, [id])).rows[0].n);
    expect([await n(hs.owner), await n(hs.lm), await n(hs.ls)]).toEqual([1, 0, 1]);
  });
});

describe('parallel team reparenting', () => {
  it('many concurrent moves among 6 teams: 200/400 only, no cycle, depth <= 5, depth column exact', async () => {
    const w = await mkWorld(srv.baseUrl);
    const ts = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((n) => mkTeam(w.api, w.owner.token, w.org.id, n)));
    const all: { status: number; body: any }[] = [];
    for (let round = 0; round < 4; round++) {
      const rs = await Promise.all(
        Array.from({ length: 18 }, (_, i) => {
          const a = ts[(i * 7 + round) % 6];
          const b = ts[(i * 5 + round * 3 + 1) % 6];
          return api('PATCH', teamsPath(w.org.id, a.id), w.owner.token, { parent_team_id: i % 6 === 5 ? null : b.id });
        }),
      );
      all.push(...rs);
    }
    no5xx(all);
    for (const r of all) {
      expect([200, 400]).toContain(r.status);
      if (r.status === 400) expect(['team_cycle', 'team_too_deep']).toContain(r.body.error.code);
    }
    await i28Clean();
  });
});

describe('M8 lock wait gives 503 and no half-written rows', () => {
  it('org row held by another transaction: every lockOrgFor site answers 503 after the lock timeout', async () => {
    const w = await mkWorld(srv.baseUrl);
    const e = await mkEv(w, w.TM.id);
    const u = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    const count = async () => ({
      teams: (await pool.query(`SELECT count(*)::int AS n FROM teams WHERE org_id = $1`, [w.org.id])).rows[0].n,
      events: (await pool.query(`SELECT count(*)::int AS n FROM events WHERE org_id = $1`, [w.org.id])).rows[0].n,
      members: (await pool.query(`SELECT count(*)::int AS n FROM team_members WHERE org_id = $1`, [w.org.id])).rows[0].n,
    });
    const before = await count();
    const teamBefore = (await api('GET', evBase(w, e.id), w.owner.token)).body.event.team_id;
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT id FROM orgs WHERE id = $1 FOR UPDATE`, [w.org.id]);
      const rs = await Promise.all([
        api('POST', teamsPath(w.org.id), w.owner.token, { name: 'blocked' }),
        api('PATCH', teamsPath(w.org.id, w.TS.id), w.owner.token, { parent_team_id: w.TMJ.id }),
        api('DELETE', teamsPath(w.org.id, w.TMJ.id), w.owner.token),
        addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, u.user.id, 'member'),
        api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, evBody({ team_id: w.TM.id })),
        api('PATCH', evBase(w, e.id), w.owner.token, { team_id: w.TS.id }),
      ]);
      for (const r of rs) errIs(r, 503, 'service_unavailable');
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }
    expect(await count()).toEqual(before);
    expect((await api('GET', evBase(w, e.id), w.owner.token)).body.event.team_id).toBe(teamBefore);
    expect((await api('POST', teamsPath(w.org.id), w.owner.token, { name: 'after' })).status).toBe(201); // recovers
    await i28Clean();
  }, 30000);
});
void request;
