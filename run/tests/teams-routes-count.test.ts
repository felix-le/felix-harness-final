// J20 X71: all 15 event-scoped routes, one table (tests/helpers/teams.ts). An invisible actor gets 404 with the same body
// as for an unknown id on every route. Runs after J17a, J17b, J19, J18 merged.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, closeDb } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkApi, mkWorld, mkStaff, addTeamMember, EVENT_SCOPED_ROUTES } from './helpers/teams.js';
import { order, pay } from './helpers/event-cancel.js';
import { csvFile, fileBody, postImport, putCover, pngOf } from './helpers/import-cover.js';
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

describe('X71 all 15 event-scoped routes', () => {
  it('table holds exactly 15 rows, numbered 1..15', () => {
    expect(EVENT_SCOPED_ROUTES.length).toBe(15);
    expect(EVENT_SCOPED_ROUTES.map((r) => r.n)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  });

  it('invisible actor: 404 not_found on every row, same body as an unknown id; owner is not 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    const inv = await mkStaff(srv.baseUrl, w.owner.token, w.org.id); // member of TMJ: does not cover TM
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TMJ.id, inv.user.id, 'member')).status).toBe(201);
    const o = w.owner.token;
    const c = await api('POST', `/api/orgs/${w.org.id}/events`, o, { title: 'E', timezone: 'UTC', starts_at_local: '2030-01-01T10:00', ends_at_local: '2030-01-01T12:00', team_id: w.TM.id });
    expect(c.status).toBe(201);
    const e = c.body.event.id as string;
    const tt = (await api('POST', `/api/orgs/${w.org.id}/events/${e}/ticket-types`, o, { name: 'P', price_cents: 500, quantity: 50 })).body.ticket_type.id as string;
    expect((await api('POST', `/api/orgs/${w.org.id}/events/${e}/publish`, o)).status).toBe(200);
    const buyer = await mkUser(srv.baseUrl);
    const mkOrd = async () => (await order(srv.baseUrl, buyer.token, e, tt, 1)).body.order.id as string;
    const ord = await mkOrd();
    const ordPaid = await mkOrd();
    const pd = await pay(srv.baseUrl, buyer.token, ordPaid);
    expect(pd.status).toBe(200);
    const ticketId = pd.body.tickets[0].id as string;

    const sub = (p: string, ev: string, ordId: string, ttId: string) => p.replace('{o}', w.org.id).replace('{e}', ev).replace('{ord}', ordId).replace('{tt}', ttId);
    const call = async (r: (typeof EVENT_SCOPED_ROUTES)[number], token: string, ev: string, ordId: string, ttId: string) => {
      const p = sub(r.path, ev, ordId, ttId);
      switch (r.n) {
        case 2: return api(r.method, p, token, { title: 'zz' });
        case 5: return api(r.method, p, token, { name: 'x', price_cents: 1, quantity: 1 });
        case 6: return api(r.method, p, token, { name: 'y' });
        case 9: return postImport(srv.baseUrl, token, w.org.id, ev, csvFile('email,name,ticket_type\n'));
        case 10: return putCover(srv.baseUrl, token, w.org.id, ev, fileBody(pngOf(100), 'c.png', 'image/png'));
        case 11: return api(r.method, p, token, { code: 'nope' });
        case 12: return refund(srv.baseUrl, token, w.org.id, ordId, [ticketId]);
        case 14: return api(r.method, p, token, { card_number: '4242424242424242' });
        default: return api(r.method, p, token);
      }
    };
    for (const r of EVENT_SCOPED_ROUTES) {
      const ordId = r.n === 12 ? ordPaid : ord;
      const got = await call(r, inv.token, e, ordId, tt);
      const unknown = await call(r, inv.token, 'evt_unknown', r.n >= 12 ? 'ord_unknown' : ordId, 'tt_unknown');
      expect([r.n, got.status, got.body?.error?.code]).toEqual([r.n, 404, 'not_found']);
      expect([r.n, unknown.status]).toEqual([r.n, 404]);
      expect([r.n, got.body]).toEqual([r.n, unknown.body]);
      const own = await call(r, o, e, ordId, tt); // control: the route exists and the owner is not told 404 for the event
      if (r.n !== 11) expect([r.n, own.status === 404]).toEqual([r.n, false]); // 11: the code is unknown for the owner too
    }
  });
});
