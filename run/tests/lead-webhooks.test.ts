// J19 (twist 1): webhook ownership by leads and the fire-time lead filter (R167, R168, X81, D54, D58, D59, D60).
// Events get their team by SQL UPDATE (no API sets events.team_id before J17a); everything else is seeded through the API.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkWorld, mkTeam, addTeamMember, rmTeamMember, errIs } from './helpers/teams.js';
import { mkEvent, mkTicketType } from './helpers/events.js';
import { mkUser } from './helpers/orgs.js';
import { mkWebhook } from './helpers/webhook-registry.js';
import { cancelEvent, order, pay } from './helpers/event-cancel.js';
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

type W = Awaited<ReturnType<typeof mkWorld>>;
const wh = (o: string, ...r: string[]) => `/api/orgs/${o}/webhooks${r.map((x) => `/${x}`).join('')}`;
const hook = async (w: W, token: string, events = ['order.paid']) => {
  const r = await mkWebhook(srv.baseUrl, token, w.org.id, 'http://127.0.0.1:9/hook', events);
  expect(r.status).toBe(201);
  return r.body.webhook.id as string;
};
const mkEv = async (w: W, teamId: string | null) => {
  const { event } = await mkEvent(srv.baseUrl, w.owner.token, w.org.id);
  if (teamId) await pool.query(`UPDATE events SET team_id = $1 WHERE id = $2 AND org_id = $3`, [teamId, event.id, w.org.id]);
  return event.id as string;
};
const fire = (w: W, type: string, eventId?: string) => withTx((tx) => (emit as any)(tx, w.org.id, type, { order: { id: 'ord_x' } }, eventId));
const jobs = async (hookId: string, type?: string) =>
  Number((await pool.query(`SELECT count(*) AS n FROM webhook_jobs j JOIN webhook_events e ON e.id = j.event_id WHERE j.webhook_id = $1 AND ($2::text IS NULL OR e.type = $2)`, [hookId, type ?? null])).rows[0].n);

describe('R167 webhook role matrix', () => {
  it('401 / 404 / 403 for no token, outsider, staff without team, team member; all four routes', async () => {
    const w = await mkWorld(srv.baseUrl);
    const id = await hook(w, w.owner.token);
    const routes: [string, string, unknown?][] = [
      ['POST', wh(w.org.id), { url: 'http://127.0.0.1:9/h', events: ['order.paid'] }],
      ['GET', wh(w.org.id)],
      ['DELETE', wh(w.org.id, id)],
      ['GET', wh(w.org.id, id, 'deliveries')],
    ];
    for (const [m, p, b] of routes) {
      expect((await w.api(m, p, undefined, b)).status).toBe(401);
      expect((await w.api(m, p, w.outsider.token, b)).status).toBe(404);
      errIs(await w.api(m, p, w.s0.token, b), 403, 'forbidden');
      errIs(await w.api(m, p, w.sm.token, b), 403, 'forbidden');
    }
  });

  it('owner creates, lists and deletes any webhook (D54); lead sees and deletes only own', async () => {
    const w = await mkWorld(srv.baseUrl);
    const ownerHook = await hook(w, w.owner.token);
    const lm = await w.api('POST', wh(w.org.id), w.lm.token, { url: 'http://127.0.0.1:9/h', events: ['order.paid'] });
    expect(lm.status).toBe(201);
    expect(typeof lm.body.secret).toBe('string');
    expect(Object.keys(lm.body.webhook).sort()).toEqual(['created_at', 'events', 'id', 'url']);
    const lmId = lm.body.webhook.id as string;
    const laId = await hook(w, w.la.token);

    const ownerList = (await w.api('GET', wh(w.org.id), w.owner.token)).body.items.map((x: any) => x.id);
    expect(ownerList.sort()).toEqual([ownerHook, lmId, laId].sort());
    expect((await w.api('GET', wh(w.org.id), w.lm.token)).body.items.map((x: any) => x.id)).toEqual([lmId]);
    expect((await w.api('GET', wh(w.org.id), w.la.token)).body.items.map((x: any) => x.id)).toEqual([laId]);
    expect((await w.api('GET', wh(w.org.id), w.ls.token)).body.items).toEqual([]);

    // other lead: delete and deliveries are 404, hook survives
    errIs(await w.api('DELETE', wh(w.org.id, lmId), w.la.token), 404, 'not_found');
    errIs(await w.api('GET', wh(w.org.id, lmId, 'deliveries'), w.la.token), 404, 'not_found');
    errIs(await w.api('DELETE', wh(w.org.id, ownerHook), w.lm.token), 404, 'not_found');
    errIs(await w.api('GET', wh(w.org.id, ownerHook, 'deliveries'), w.lm.token), 404, 'not_found');
    expect((await w.api('GET', wh(w.org.id, lmId, 'deliveries'), w.lm.token)).status).toBe(200);
    expect((await w.api('GET', wh(w.org.id, lmId, 'deliveries'), w.owner.token)).status).toBe(200);
    expect((await w.api('DELETE', wh(w.org.id, lmId), w.lm.token)).status).toBe(204);
    expect((await w.api('DELETE', wh(w.org.id, laId), w.owner.token)).status).toBe(204);
    expect((await w.api('DELETE', wh(w.org.id, ownerHook), w.owner.token)).status).toBe(204);
    expect((await w.api('GET', wh(w.org.id), w.owner.token)).body.items).toEqual([]);
  });

  it('scope is stored: owner hook org, lead hook lead; lead of another org is 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    const a = await hook(w, w.owner.token);
    const b = await hook(w, w.lm.token);
    const rows = (await pool.query(`SELECT id, scope, created_by FROM webhooks WHERE org_id = $1`, [w.org.id])).rows;
    expect(rows.find((r) => r.id === a)).toMatchObject({ scope: 'org', created_by: w.owner.user.id });
    expect(rows.find((r) => r.id === b)).toMatchObject({ scope: 'lead', created_by: w.lm.user.id });
    const w2 = await mkWorld(srv.baseUrl);
    expect((await w2.api('GET', wh(w.org.id), w2.lm.token)).status).toBe(404);
  });

  it('lead create keeps SSRF and validation rules', async () => {
    const w = await mkWorld(srv.baseUrl);
    errIs(await w.api('POST', wh(w.org.id), w.lm.token, { url: 'http://10.0.0.1/x', events: ['order.paid'] }), 400, 'validation_error');
    errIs(await w.api('POST', wh(w.org.id), w.lm.token, { url: 'http://127.0.0.1:9/x', events: ['nope'] }), 400, 'validation_error');
  });
});

describe('R168 fire-time lead filter (emit)', () => {
  it('per-type: eventId given -> lead filter; missing -> org scope only', async () => {
    const w = await mkWorld(srv.baseUrl);
    const E = await mkEv(w, w.TM.id);
    const types = ['order.paid', 'order.refunded', 'ticket.checked_in', 'waitlist.promoted', 'event.cancelled'];
    const hs = {
      owner: await hook(w, w.owner.token, types),
      lm: await hook(w, w.lm.token, types),
      la: await hook(w, w.la.token, types),
      ls: await hook(w, w.ls.token, types),
    };
    for (const t of types) {
      await fire(w, t, E);
      expect([t, await jobs(hs.owner, t), await jobs(hs.lm, t), await jobs(hs.la, t), await jobs(hs.ls, t)]).toEqual([t, 1, 1, 1, 0]);
      await fire(w, t); // no eventId: org scope only
      expect([t, await jobs(hs.owner, t), await jobs(hs.lm, t), await jobs(hs.la, t), await jobs(hs.ls, t)]).toEqual([t, 2, 1, 1, 0]);
    }
  });

  it('event without a team: lead hooks get nothing, owner hook gets it', async () => {
    const w = await mkWorld(srv.baseUrl);
    const E0 = await mkEv(w, null);
    const o = await hook(w, w.owner.token);
    const l = await hook(w, w.la.token);
    await fire(w, 'order.paid', E0);
    expect([await jobs(o), await jobs(l)]).toEqual([1, 0]);
  });

  it('ancestor lead covers a child-team event; sibling lead does not; event of another team is a miss', async () => {
    const w = await mkWorld(srv.baseUrl);
    const EJ = await mkEv(w, w.TMJ.id);
    const ES = await mkEv(w, w.TS.id);
    const la = await hook(w, w.la.token);
    const lm = await hook(w, w.lm.token);
    const ls = await hook(w, w.ls.token);
    await fire(w, 'order.paid', EJ);
    expect([await jobs(la), await jobs(lm), await jobs(ls)]).toEqual([1, 1, 0]);
    await fire(w, 'order.paid', ES);
    expect([await jobs(la), await jobs(lm), await jobs(ls)]).toEqual([2, 1, 1]);
  });

  it('D58 NULL creator receives nothing; org hook with NULL creator still receives', async () => {
    const w = await mkWorld(srv.baseUrl);
    const E = await mkEv(w, w.TM.id);
    const l = await hook(w, w.lm.token);
    const o = await hook(w, w.owner.token);
    await pool.query(`UPDATE webhooks SET created_by = NULL WHERE id = ANY($1::text[])`, [[l, o]]);
    await fire(w, 'order.paid', E);
    expect([await jobs(l), await jobs(o)]).toEqual([0, 1]);
  });

  it('removed lead keeps the hook and gets nothing; re-added lead gets new events only', async () => {
    const w = await mkWorld(srv.baseUrl);
    const E = await mkEv(w, w.TM.id);
    const h = await hook(w, w.lm.token);
    await fire(w, 'order.paid', E);
    expect(await jobs(h)).toBe(1);
    // move lm to TS as member (last-team rule), then drop the TM lead role
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, w.lm.user.id, 'member')).status).toBe(201);
    expect((await rmTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.lm.user.id)).status).toBe(204);
    errIs(await w.api('GET', wh(w.org.id), w.lm.token), 403, 'forbidden'); // no longer a lead
    expect((await w.api('GET', wh(w.org.id), w.owner.token)).body.items.map((i: any) => i.id)).toContain(h); // hook kept
    await fire(w, 'order.paid', E);
    expect(await jobs(h)).toBe(1); // D59: queued job stays, nothing new
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.lm.user.id, 'lead')).status).toBe(201);
    await fire(w, 'order.paid', E);
    expect(await jobs(h)).toBe(2);
  });

  it('D60: org-scope hook survives demotion of its owner; lead hook of a promoted creator gets nothing; removed member keeps hook', async () => {
    const w = await mkWorld(srv.baseUrl);
    const E = await mkEv(w, w.TM.id);
    const lead = await hook(w, w.lm.token);
    const org = await hook(w, w.owner.token);
    await pool.query(`UPDATE memberships SET role = 'owner' WHERE org_id = $1 AND user_id = $2`, [w.org.id, w.lm.user.id]);
    await fire(w, 'order.paid', E);
    expect([await jobs(lead), await jobs(org)]).toEqual([0, 1]);
    await pool.query(`UPDATE memberships SET role = 'staff' WHERE org_id = $1 AND user_id = $2`, [w.org.id, w.lm.user.id]);
    // an org-scope hook of a demoted owner keeps receiving
    const x = await mkUser(srv.baseUrl);
    await pool.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')`, [w.org.id, x.user.id]);
    const xh = await hook(w, x.token);
    await pool.query(`UPDATE memberships SET role = 'staff' WHERE org_id = $1 AND user_id = $2`, [w.org.id, x.user.id]);
    await fire(w, 'order.paid', E);
    expect(await jobs(xh)).toBe(1);
    // removed org member: hooks persist, owner still sees and deletes them
    expect((await w.api('DELETE', `/api/orgs/${w.org.id}/members/${w.lm.user.id}`, w.owner.token)).status).toBe(204);
    expect((await w.api('GET', wh(w.org.id), w.owner.token)).body.items.map((i: any) => i.id)).toContain(lead);
    const before = await jobs(lead);
    await fire(w, 'order.paid', E);
    expect(await jobs(lead)).toBe(before);
    expect((await w.api('DELETE', wh(w.org.id, lead), w.owner.token)).status).toBe(204);
  });
});

describe('R168 cancel cascade lead filter (X81)', () => {
  it('cancel of a not-led event gives a lead no order.refunded / event.cancelled job; a led event does', async () => {
    const w = await mkWorld(srv.baseUrl);
    const types = ['order.refunded', 'event.cancelled'];
    const sale = async (teamId: string) => {
      const E = await mkEv(w, teamId);
      const { tt } = await mkTicketType(srv.baseUrl, w.owner.token, w.org.id, E, { price_cents: 500 });
      expect((await w.api('POST', `/api/orgs/${w.org.id}/events/${E}/publish`, w.owner.token)).status).toBe(200);
      const buyer = await mkUser(srv.baseUrl);
      const o = await order(srv.baseUrl, buyer.token, E, tt.id);
      expect(o.status).toBe(201);
      expect((await pay(srv.baseUrl, buyer.token, o.body.order.id)).status).toBe(200);
      return E;
    };
    const hs = {
      owner: await hook(w, w.owner.token, types),
      lm: await hook(w, w.lm.token, types),
      ls: await hook(w, w.ls.token, types),
    };
    const EM = await sale(w.TM.id);
    const ES = await sale(w.TS.id);
    expect((await cancelEvent(srv.baseUrl, w.owner.token, w.org.id, ES)).status).toBe(200);
    expect([await jobs(hs.owner, 'order.refunded'), await jobs(hs.owner, 'event.cancelled')]).toEqual([1, 1]);
    expect([await jobs(hs.lm, 'order.refunded'), await jobs(hs.lm, 'event.cancelled')]).toEqual([0, 0]);
    expect([await jobs(hs.ls, 'order.refunded'), await jobs(hs.ls, 'event.cancelled')]).toEqual([1, 1]);
    expect((await cancelEvent(srv.baseUrl, w.owner.token, w.org.id, EM)).status).toBe(200);
    expect([await jobs(hs.owner, 'order.refunded'), await jobs(hs.owner, 'event.cancelled')]).toEqual([2, 2]);
    expect([await jobs(hs.lm, 'order.refunded'), await jobs(hs.lm, 'event.cancelled')]).toEqual([1, 1]);
    expect([await jobs(hs.ls, 'order.refunded'), await jobs(hs.ls, 'event.cancelled')]).toEqual([1, 1]);
  });

  it('cancel gives NULL-creator lead hooks nothing', async () => {
    const w = await mkWorld(srv.baseUrl);
    const E = await mkEv(w, w.TM.id);
    const h = await hook(w, w.lm.token, ['event.cancelled']);
    await pool.query(`UPDATE webhooks SET created_by = NULL WHERE id = $1`, [h]);
    expect((await cancelEvent(srv.baseUrl, w.owner.token, w.org.id, E)).status).toBe(200);
    expect(await jobs(h)).toBe(0);
  });
});
