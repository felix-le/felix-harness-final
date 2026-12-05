// J17b (twist 1): 404-first team scoping on routes 4-11, 13-15 plus filtered lists. Role matrix groups R1, R1b, R1c, R2; X70, X72, X84.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkApi, errIs, mkWorld, mkTeam, mkStaff, addTeamMember } from './helpers/teams.js';
import { csvFile, fileBody, postImport, putCover, pngOf } from './helpers/import-cover.js';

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
type W = Awaited<ReturnType<typeof mkWorld>> & { sp: any; sd: any; ld: any };
let k = 0;
const idem = () => ({ 'idempotency-key': `k-${Date.now()}-${k++}` });

async function world(): Promise<W> {
  const w: any = await mkWorld(srv.baseUrl);
  w.sp = await mkStaff(srv.baseUrl, w.owner.token, w.org.id); // member of T (covers E, flows down)
  w.sd = await mkStaff(srv.baseUrl, w.owner.token, w.org.id); // member of TMJ (does not cover E)
  w.ld = await mkStaff(srv.baseUrl, w.owner.token, w.org.id); // lead of TMJ
  await addTeamMember(w.api, w.owner.token, w.org.id, w.T.id, w.sp.user.id, 'member');
  await addTeamMember(w.api, w.owner.token, w.org.id, w.TMJ.id, w.sd.user.id, 'member');
  await addTeamMember(w.api, w.owner.token, w.org.id, w.TMJ.id, w.ld.user.id, 'lead');
  return w;
}
const actors = (w: W) => ({
  visible: { O: w.owner, S0: w.s0, Sc: w.sm, Sp: w.sp, L: w.lm, La: w.la } as Record<string, any>,
  invisible: { Sd: w.sd, Sn: w.ls /* lead of TS; also covers Sn-as-member case below */, Ld: w.ld } as Record<string, any>,
});

/** Published event with a free type and a paid type; team set by SQL (the create route may not take team_id yet). */
async function mkEv(w: W, team: string | null) {
  const ev = await api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, { title: 'E', timezone: 'UTC', starts_at_local: '2030-01-01T10:00', ends_at_local: '2030-01-01T12:00' });
  expect(ev.status).toBe(201);
  const id = ev.body.event.id as string;
  if (team) await pool.query(`UPDATE events SET team_id = $1 WHERE id = $2 AND org_id = $3`, [team, id, w.org.id]);
  const free = (await api('POST', `/api/orgs/${w.org.id}/events/${id}/ticket-types`, w.owner.token, { name: 'Free', price_cents: 0, quantity: 100 })).body.ticket_type;
  const paid = (await api('POST', `/api/orgs/${w.org.id}/events/${id}/ticket-types`, w.owner.token, { name: 'Paid', price_cents: 500, quantity: 100 })).body.ticket_type;
  expect((await api('POST', `/api/orgs/${w.org.id}/events/${id}/publish`, w.owner.token)).status).toBe(200);
  return { id, free, paid, base: `/api/orgs/${w.org.id}/events/${id}` };
}
async function order(eventId: string, token: string, ttId: string, quantity = 1) {
  const r = await request(srv.baseUrl, 'POST', `/api/events/${eventId}/orders`, { token, headers: idem(), body: { items: [{ ticket_type_id: ttId, quantity }] } });
  expect(r.status).toBe(201);
  return r.body.order.id as string;
}
const codes = async (eventId: string) => (await pool.query(`SELECT code FROM tickets WHERE event_id = $1 ORDER BY seq`, [eventId])).rows.map((r: any) => r.code as string);

describe('R1 event-scoped routes 4-11, 13 x actors', () => {
  it('A 401 and N 404 on every route', async () => {
    const w = await world();
    const e = await mkEv(w, w.TM.id);
    const o = await order(e.id, (await mkUser(srv.baseUrl)).token, e.free.id);
    const routes: [string, string, any][] = [
      ['POST', `${e.base}/cancel`, undefined],
      ['POST', `${e.base}/ticket-types`, { name: 'x', price_cents: 1, quantity: 1 }],
      ['PATCH', `${e.base}/ticket-types/${e.free.id}`, { name: 'y' }],
      ['GET', `${e.base}/attendees`, undefined],
      ['GET', `${e.base}/attendees.csv`, undefined],
      ['POST', `${e.base}/check-in`, { code: 'c' }],
      ['GET', `/api/orders/${o}`, undefined],
    ];
    for (const [m, p, b] of routes) {
      expect((await request(srv.baseUrl, m, p, { body: b })).status).toBe(401);
      if (!p.startsWith('/api/orders')) errIs(await api(m, p, w.outsider.token, b), 404, 'not_found');
    }
    expect((await postImport(srv.baseUrl, undefined, w.org.id, e.id, csvFile('email,name,ticket_type\n'))).status).toBe(401);
    expect((await putCover(srv.baseUrl, undefined, w.org.id, e.id, fileBody(pngOf(100), 'c.png', 'image/png'))).status).toBe(401);
    expect((await postImport(srv.baseUrl, w.outsider.token, w.org.id, e.id, csvFile('email,name,ticket_type\n'))).status).toBe(404);
    expect((await putCover(srv.baseUrl, w.outsider.token, w.org.id, e.id, fileBody(pngOf(100), 'c.png', 'image/png'))).status).toBe(404);
  });

  it('visible actors (O, S0, Sc, Sp, L, La) succeed on routes 5-11 and 13', async () => {
    const w = await world();
    const e = await mkEv(w, w.TM.id);
    const buyer = await mkUser(srv.baseUrl);
    const ord = await order(e.id, buyer.token, e.free.id, 6);
    const cs = await codes(e.id);
    let i = 0;
    for (const [name, a] of Object.entries(actors(w).visible)) {
      const tag = name;
      const r5 = await api('POST', `${e.base}/ticket-types`, a.token, { name: `t-${tag}`, price_cents: 1, quantity: 5 });
      expect([name, r5.status]).toEqual([name, 201]);
      expect([name, (await api('PATCH', `${e.base}/ticket-types/${r5.body.ticket_type.id}`, a.token, { name: `u-${tag}` })).status]).toEqual([name, 200]);
      expect([name, (await api('GET', `${e.base}/attendees`, a.token)).status]).toEqual([name, 200]);
      expect([name, (await api('GET', `${e.base}/attendees.csv`, a.token)).status]).toEqual([name, 200]);
      expect([name, (await postImport(srv.baseUrl, a.token, w.org.id, e.id, csvFile(`email,name,ticket_type\n${tag.toLowerCase()}@x.test,N,Free\n`))).status]).toEqual([name, 200]);
      expect([name, (await putCover(srv.baseUrl, a.token, w.org.id, e.id, fileBody(pngOf(100), 'c.png', 'image/png'))).status]).toEqual([name, 200]);
      expect([name, (await api('POST', `${e.base}/check-in`, a.token, { code: cs[i++] })).status]).toEqual([name, 200]);
      expect([name, (await api('GET', `/api/orders/${ord}`, a.token)).status]).toEqual([name, 200]);
    }
  });

  it('invisible actors (Sd, Sn member of TS, Ls, Ld) get 404 before 403 and 400, also with malformed bodies', async () => {
    const w = await world();
    const sn = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, sn.user.id, 'member');
    const e = await mkEv(w, w.TM.id);
    const ord = await order(e.id, (await mkUser(srv.baseUrl)).token, e.free.id);
    const cs = await codes(e.id);
    const inv = { ...actors(w).invisible, SnMember: sn };
    for (const [name, a] of Object.entries(inv)) {
      const res = [
        await api('POST', `${e.base}/ticket-types`, a.token, { name: 123 }),
        await api('POST', `${e.base}/ticket-types`, a.token, { name: 'ok', price_cents: 1, quantity: 1 }),
        await api('PATCH', `${e.base}/ticket-types/${e.free.id}`, a.token, { quantity: 'x' }),
        await api('PATCH', `${e.base}/ticket-types/${e.free.id}`, a.token, { name: 'ok' }),
        await api('GET', `${e.base}/attendees`, a.token),
        await api('GET', `${e.base}/attendees?limit=0&q=${'a'.repeat(300)}`, a.token),
        await api('GET', `${e.base}/attendees.csv`, a.token),
        await api('POST', `${e.base}/check-in`, a.token, {}),
        await api('POST', `${e.base}/check-in`, a.token, { code: cs[0] }),
        await api('GET', `/api/orders/${ord}`, a.token),
        await postImport(srv.baseUrl, a.token, w.org.id, e.id, 'garbage', 'text/plain'),
        await postImport(srv.baseUrl, a.token, w.org.id, e.id, csvFile('email,name,ticket_type\n')),
        await putCover(srv.baseUrl, a.token, w.org.id, e.id, 'garbage', 'text/plain'),
        await putCover(srv.baseUrl, a.token, w.org.id, e.id, fileBody(pngOf(100), 'c.png', 'image/png')),
      ];
      res.forEach((r, n) => expect([name, n, r.status, r.body?.error?.code]).toEqual([name, n, 404, 'not_found']));
    }
    // nothing happened
    expect((await pool.query(`SELECT count(*)::int AS n FROM ticket_types WHERE event_id = $1`, [e.id])).rows[0].n).toBe(2);
    expect((await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status = 'checked_in'`, [e.id])).rows[0].n).toBe(0);
  });

  it('E0 (no team): every actor succeeds on the staff routes', async () => {
    const w = await world();
    const e = await mkEv(w, null);
    const all = { ...actors(w).visible, ...actors(w).invisible };
    for (const [name, a] of Object.entries(all)) {
      expect([name, (await api('GET', `${e.base}/attendees`, a.token)).status]).toEqual([name, 200]);
      expect([name, (await api('POST', `${e.base}/ticket-types`, a.token, { name: `n-${name}`, price_cents: 1, quantity: 1 })).status]).toEqual([name, 201]);
    }
  });

  it('a user in no team of the org covers every event (rule 3)', async () => {
    const w = await world();
    const e = await mkEv(w, w.TS.id);
    expect((await api('GET', `${e.base}/attendees`, w.s0.token)).status).toBe(200);
    errIs(await api('GET', `${e.base}/attendees`, w.sm.token), 404, 'not_found');
  });
});

describe('R1b pay and cancel as non-buyer x actors', () => {
  it('A 401, N 404, visible 403, invisible 404; buyer succeeds regardless of coverage', async () => {
    const w = await world();
    const e = await mkEv(w, w.TM.id);
    const buyer = await mkUser(srv.baseUrl);
    const o1 = await order(e.id, buyer.token, e.paid.id);
    const o2 = await order(e.id, buyer.token, e.paid.id);
    for (const [m, o, b] of [['POST', o1, { card_number: '4242424242424242' }], ['POST', o2, undefined]] as const) {
      const suffix = o === o1 ? 'pay' : 'cancel';
      const p = `/api/orders/${o}/${suffix}`;
      expect((await request(srv.baseUrl, m, p, { body: b })).status).toBe(401);
      errIs(await api(m, p, w.outsider.token, b), 404, 'not_found');
      for (const [name, a] of Object.entries(actors(w).visible)) {
        const r = await api(m, p, a.token, b);
        expect([suffix, name, r.status, r.body?.error?.code]).toEqual([suffix, name, 403, 'forbidden']);
      }
      for (const [name, a] of Object.entries(actors(w).invisible)) {
        const r = await api(m, p, a.token, suffix === 'pay' ? { card_number: 'bad' } : undefined);
        expect([suffix, name, r.status, r.body?.error?.code]).toEqual([suffix, name, 404, 'not_found']);
      }
    }
    const paid = await api('POST', `/api/orders/${o1}/pay`, buyer.token, { card_number: '4242424242424242' });
    expect(paid.status).toBe(200);
    expect((await api('POST', `/api/orders/${o2}/cancel`, buyer.token)).status).toBe(200);
  });
});

describe('R1c event cancel x actors (owner-only)', () => {
  it('A 401, N 404, staff and leads 403 when visible, 404 when invisible (also malformed), O 200', async () => {
    const w = await world();
    const e = await mkEv(w, w.TM.id);
    const p = `${e.base}/cancel`;
    expect((await request(srv.baseUrl, 'POST', p)).status).toBe(401);
    errIs(await api('POST', p, w.outsider.token), 404, 'not_found');
    for (const [name, a] of Object.entries(actors(w).visible)) {
      if (name === 'O') continue;
      const r = await api('POST', p, a.token);
      expect([name, r.status, r.body?.error?.code]).toEqual([name, 403, 'forbidden']);
    }
    for (const [name, a] of Object.entries(actors(w).invisible)) {
      for (const body of [undefined, { junk: 1 }]) {
        const r = await api('POST', p, a.token, body);
        expect([name, r.status, r.body?.error?.code]).toEqual([name, 404, 'not_found']);
      }
    }
    errIs(await api('POST', `/api/orgs/${w.org.id}/events/evt_${'x'.repeat(22)}/cancel`, w.sm.token), 404, 'not_found');
    const r = await api('POST', p, w.owner.token);
    expect(r.status).toBe(200);
    expect(r.body.event.status).toBe('cancelled');
  });
  it('E0: owner 200, every staff and lead 403', async () => {
    const w = await world();
    const e = await mkEv(w, null);
    const p = `${e.base}/cancel`;
    for (const [name, a] of Object.entries({ ...actors(w).visible, ...actors(w).invisible })) {
      if (name === 'O') continue;
      const r = await api('POST', p, a.token);
      expect([name, r.status]).toEqual([name, 403]);
    }
    expect((await api('POST', p, w.owner.token)).status).toBe(200);
  });
});

describe('R2 / X72 lists are filtered', () => {
  it('orders list: covered and NULL-team orders only; cursors valid; replayed cursor of another caller kind is 400', async () => {
    const w = await world();
    const eTM = await mkEv(w, w.TM.id);
    const eTS = await mkEv(w, w.TS.id);
    const eT = await mkEv(w, w.T.id);
    const e0 = await mkEv(w, null);
    const buyer = await mkUser(srv.baseUrl);
    const o: Record<string, string[]> = {};
    for (const [n, e] of Object.entries({ TM: eTM, TS: eTS, T: eT, E0: e0 })) o[n] = [await order(e.id, buyer.token, e.free.id), await order(e.id, buyer.token, e.free.id)];
    const walk = async (token: string, limit = 2) => {
      const ids: string[] = [];
      let cursor: string | null = null;
      for (let n = 0; n < 20; n++) {
        const r: any = await api('GET', `/api/orgs/${w.org.id}/orders?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`, token);
        expect(r.status).toBe(200);
        ids.push(...r.body.items.map((x: any) => x.id));
        cursor = r.body.next_cursor;
        if (!cursor) break;
      }
      return ids;
    };
    const set = (...ks: string[]) => ks.flatMap((x) => o[x]).sort();
    expect((await walk(w.owner.token)).sort()).toEqual(set('TM', 'TS', 'T', 'E0'));
    expect((await walk(w.s0.token)).sort()).toEqual(set('TM', 'TS', 'T', 'E0')); // no team: covers all
    expect((await walk(w.sm.token)).sort()).toEqual(set('TM', 'E0')); // member of TM
    expect((await walk(w.sp.token)).sort()).toEqual(set('TM', 'TS', 'T', 'E0')); // member of T: flows down
    expect((await walk(w.sd.token)).sort()).toEqual(set('E0')); // TMJ member: no flow up
    expect((await walk(w.ls.token, 1)).sort()).toEqual(set('TS', 'E0'));
    // cursor replay across callers
    const ownerPage: any = await api('GET', `/api/orgs/${w.org.id}/orders?limit=1`, w.owner.token);
    expect(ownerPage.body.next_cursor).toBeTruthy();
    for (const a of [w.sm, w.sd, w.sp]) errIs(await api('GET', `/api/orgs/${w.org.id}/orders?cursor=${ownerPage.body.next_cursor}`, a.token), 400, 'validation_error');
    const smPage: any = await api('GET', `/api/orgs/${w.org.id}/orders?limit=1`, w.sm.token);
    expect(smPage.body.next_cursor).toBeTruthy();
    errIs(await api('GET', `/api/orgs/${w.org.id}/orders?cursor=${smPage.body.next_cursor}`, w.sd.token), 400, 'validation_error');
    errIs(await api('GET', `/api/orgs/${w.org.id}/orders?cursor=${smPage.body.next_cursor}`, w.owner.token), 400, 'validation_error');
    // ?q= does not widen
    const q: any = await api('GET', `/api/orgs/${w.org.id}/orders?q=${encodeURIComponent(buyer.email)}`, w.sd.token);
    expect(q.status).toBe(200);
    expect(q.body.items.map((x: any) => x.id).sort()).toEqual(set('E0'));
    // empty list is 200: a restricted user of a fresh org with only an invisible-event order
    const w2 = await world();
    const e2 = await mkEv(w2, w2.TM.id);
    await order(e2.id, (await mkUser(srv.baseUrl)).token, e2.free.id);
    const empty = await api('GET', `/api/orgs/${w2.org.id}/orders`, w2.sd.token);
    expect(empty.status).toBe(200);
    expect(empty.body.items).toEqual([]);
    expect(empty.body.next_cursor).toBeNull();
  });

  it('attendee list and CSV hold no invisible rows: invisible event is 404 even with q and replayed cursor', async () => {
    const w = await world();
    const e = await mkEv(w, w.TM.id);
    await order(e.id, (await mkUser(srv.baseUrl, 'Zed Visible')).token, e.free.id, 3);
    const page: any = await api('GET', `${e.base}/attendees?limit=1`, w.owner.token);
    expect(page.body.next_cursor).toBeTruthy();
    errIs(await api('GET', `${e.base}/attendees?q=Zed&cursor=${page.body.next_cursor}`, w.sd.token), 404, 'not_found');
    errIs(await api('GET', `${e.base}/attendees.csv`, w.sd.token), 404, 'not_found');
    const csv = await api('GET', `${e.base}/attendees.csv`, w.sm.token);
    expect(csv.status).toBe(200);
  });
});

describe('X70 coverage flows down only', () => {
  it('member of TM: TM 200, TMJ 200, T 404, TS 404, no team 200', async () => {
    const w = await world();
    const cases: [string, string | null, number][] = [['TM', w.TM.id, 200], ['TMJ', w.TMJ.id, 200], ['T', w.T.id, 404], ['TS', w.TS.id, 404], ['none', null, 200]];
    for (const [n, team, status] of cases) {
      const e = await mkEv(w, team);
      const r = await api('GET', `${e.base}/attendees`, w.sm.token);
      expect([n, r.status]).toEqual([n, status]);
    }
  });
});

describe('X84 buyer unaffected', () => {
  it('a restricted staff member buys, reads, pays and cancels own orders for an event they cannot see; staff routes stay 404', async () => {
    const w = await world();
    const e = await mkEv(w, w.TM.id);
    const sd = w.sd.token;
    const pub = await request(srv.baseUrl, 'GET', `/api/events/${e.id}`);
    expect(pub.status).toBe(200);
    const o1 = await order(e.id, sd, e.paid.id);
    const o2 = await order(e.id, sd, e.paid.id);
    const free = await order(e.id, sd, e.free.id);
    expect((await api('GET', `/api/orders/${o1}`, sd)).status).toBe(200);
    expect((await api('GET', `/api/orders/${free}`, sd)).status).toBe(200);
    expect((await api('POST', `/api/orders/${o1}/pay`, sd, { card_number: '4242424242424242' })).status).toBe(200);
    expect((await api('POST', `/api/orders/${o2}/cancel`, sd)).status).toBe(200);
    expect((await api('GET', '/api/me/orders', sd)).body.items.length).toBe(3);
    expect((await api('GET', '/api/me/tickets', sd)).body.items.length).toBeGreaterThan(0);
    errIs(await api('GET', `${e.base}/attendees`, sd), 404, 'not_found');
    // another buyer's order on that event stays invisible to Sd
    const other = await order(e.id, (await mkUser(srv.baseUrl)).token, e.free.id);
    errIs(await api('GET', `/api/orders/${other}`, sd), 404, 'not_found');
  });
});
