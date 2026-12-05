// J18 (twist 1): lead refunds (route 12) and lead-scoped ledger. Role matrix group R6 (refunds, ledger rows), R2 ledger, X80.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkApi, errIs, mkWorld, rmTeamMember } from './helpers/teams.js';
import { refund, ledger } from './helpers/refunds-ledger.js';
import { key } from './helpers/orders-create.js';
import { payOrder } from './helpers/pay-cancel-expiry.js';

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
/** Published event (team set by SQL) with a paid order (3 x 1000) bought and paid by `buyer`. */
async function mkPaidEv(w: W, team: string | null, buyer: { token: string }) {
  const ev = await api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, { title: 'E', timezone: 'UTC', starts_at_local: '2030-01-01T10:00', ends_at_local: '2030-01-01T12:00' });
  expect(ev.status).toBe(201);
  const id = ev.body.event.id as string;
  if (team) await pool.query(`UPDATE events SET team_id = $1 WHERE id = $2 AND org_id = $3`, [team, id, w.org.id]);
  const tt = (await api('POST', `/api/orgs/${w.org.id}/events/${id}/ticket-types`, w.owner.token, { name: 'P', price_cents: 1000, quantity: 50 })).body.ticket_type;
  expect((await api('POST', `/api/orgs/${w.org.id}/events/${id}/publish`, w.owner.token)).status).toBe(200);
  const o = await request(srv.baseUrl, 'POST', `/api/events/${id}/orders`, { token: buyer.token, headers: { 'idempotency-key': key() }, body: { items: [{ ticket_type_id: tt.id, quantity: 3 }] } });
  expect(o.status).toBe(201);
  const p = await payOrder(srv.baseUrl, buyer.token, o.body.order.id);
  expect(p.status).toBe(200);
  return { id, orderId: o.body.order.id as string, tickets: p.body.tickets as any[] };
}
async function setup() {
  const w = await mkWorld(srv.baseUrl);
  const buyer = await mkUser(srv.baseUrl);
  const eM = await mkPaidEv(w, w.TM.id, buyer); // Music
  const eS = await mkPaidEv(w, w.TS.id, buyer); // Sports
  const eN = await mkPaidEv(w, null, buyer); // no team
  return { w, buyer, eM, eS, eN };
}
const ref = (w: W, tok: string | undefined, e: { orderId: string; tickets: any[] }, i = 0) => refund(srv.baseUrl, tok, w.org.id, e.orderId, [e.tickets[i].id]);
const led = (w: W, tok: string | undefined, qs = '') => ledger(srv.baseUrl, tok, w.org.id, qs);
const allLedger = async (w: W, tok: string) => {
  const items: any[] = [];
  let cursor: string | null = null;
  let summary: any;
  do {
    const r: any = await led(w, tok, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
    expect(r.status).toBe(200);
    items.push(...r.body.items);
    summary = r.body.summary;
    cursor = r.body.next_cursor ?? null;
  } while (cursor);
  return { items, summary };
};

describe('R6 refunds row x actors (route 12)', () => {
  it('A 401, N 404, owner 201 on any event', async () => {
    const { w, eM, eS, eN } = await setup();
    errIs(await ref(w, undefined, eM), 401, 'unauthenticated');
    errIs(await ref(w, w.outsider.token, eM), 404, 'not_found');
    for (const e of [eM, eS, eN]) expect((await ref(w, w.owner.token, e)).status).toBe(201);
  });
  it('lead of the event team 201; lead of an ancestor team 201', async () => {
    const { w, eM, eS } = await setup();
    const r = await ref(w, w.lm.token, eM);
    expect(r.status).toBe(201);
    expect(r.body.refund).toMatchObject({ order_id: eM.orderId, amount_cents: 1000 });
    expect((await ref(w, w.la.token, eM, 1)).status).toBe(201); // lead of T, event in TM
    expect((await ref(w, w.la.token, eS)).status).toBe(201); // lead of T, event in TS
    expect((await ref(w, w.ls.token, eS, 1)).status).toBe(201); // lead of TS
  });
  it('lead of another visible event (no team) 403', async () => {
    const { w, eN } = await setup();
    errIs(await ref(w, w.lm.token, eN), 403, 'forbidden');
    errIs(await ref(w, w.ls.token, eN), 403, 'forbidden');
  });
  it('lead of sibling team who cannot see the event 404 (both directions)', async () => {
    const { w, eM, eS } = await setup();
    errIs(await ref(w, w.ls.token, eM), 404, 'not_found'); // Sports lead, Music event
    errIs(await ref(w, w.lm.token, eS), 404, 'not_found'); // Music lead, Sports event (X80)
  });
  it('member of the event team 403; member who cannot see 404; staff in no team 403', async () => {
    const { w, eM, eS, eN } = await setup();
    errIs(await ref(w, w.sm.token, eM), 403, 'forbidden');
    errIs(await ref(w, w.sm.token, eN), 403, 'forbidden');
    errIs(await ref(w, w.sm.token, eS), 404, 'not_found');
    for (const e of [eM, eS, eN]) errIs(await ref(w, w.s0.token, e), 403, 'forbidden');
  });
  it('buyer (non-member) 404; unknown order 404 for lead', async () => {
    const { w, buyer, eM } = await setup();
    errIs(await ref(w, buyer.token, eM), 404, 'not_found');
    errIs(await refund(srv.baseUrl, w.lm.token, w.org.id, 'ord_nope', ['tkt_x']), 404, 'not_found');
  });
  it('X80: refund by lead keeps ledger balanced and nothing changed on refusal', async () => {
    const { w, eM, eS } = await setup();
    const before = (await pool.query(`SELECT count(*)::int n FROM ledger_entries WHERE order_id = $1`, [eS.orderId])).rows[0].n;
    errIs(await ref(w, w.lm.token, eS), 404, 'not_found');
    expect((await pool.query(`SELECT count(*)::int n FROM ledger_entries WHERE order_id = $1`, [eS.orderId])).rows[0].n).toBe(before);
    expect((await pool.query(`SELECT status FROM tickets WHERE id = $1`, [eS.tickets[0].id])).rows[0].status).toBe('valid');
    expect((await ref(w, w.lm.token, eM)).status).toBe(201);
    const l = await pool.query(`SELECT type, amount_cents::int a FROM ledger_entries WHERE order_id = $1 ORDER BY seq`, [eM.orderId]);
    expect(l.rows).toEqual([{ type: 'payment', a: 3000 }, { type: 'refund', a: 1000 }]);
  });
  it('lead removed from the team loses refunds immediately', async () => {
    const { w, eM } = await setup();
    expect((await ref(w, w.lm.token, eM)).status).toBe(201);
    expect((await rmTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.lm.user.id)).status).toBe(204);
    const r = await ref(w, w.lm.token, eM, 1);
    expect([403, 404]).toContain(r.status); // no team left: covers all, leads nothing
    errIs(r, 403, 'forbidden');
  });
});

describe('R6 ledger row x actors, R2 ledger filtered', () => {
  it('A 401, N 404, member 403, staff in no team 403', async () => {
    const { w } = await setup();
    errIs(await led(w, undefined), 401, 'unauthenticated');
    errIs(await led(w, w.outsider.token), 404, 'not_found');
    errIs(await led(w, w.sm.token), 403, 'forbidden');
    errIs(await led(w, w.s0.token), 403, 'forbidden');
  });
  it('owner sees everything (6 entries? 3 payments) with the full summary', async () => {
    const { w, eM } = await setup();
    await ref(w, w.owner.token, eM);
    const { items, summary } = await allLedger(w, w.owner.token);
    expect(items).toHaveLength(4);
    expect(summary).toEqual({ gross_cents: 9000, refunded_cents: 1000, net_cents: 8000, fees_cents: 0, tax_cents: 0 });
  });
  it('lead of TM sees only Music entries; summary equals those rows', async () => {
    const { w, eM, eS, eN } = await setup();
    await ref(w, w.owner.token, eM);
    await ref(w, w.owner.token, eS);
    const { items, summary } = await allLedger(w, w.lm.token);
    expect(items.map((i) => i.order_id).sort()).toEqual([eM.orderId, eM.orderId].sort());
    expect(items.some((i) => [eS.orderId, eN.orderId].includes(i.order_id))).toBe(false);
    expect(summary).toEqual({ gross_cents: 3000, refunded_cents: 1000, net_cents: 2000, fees_cents: 0, tax_cents: 0 });
    const sum = (t: string) => items.filter((i) => i.type === t).reduce((s, i) => s + i.amount_cents, 0);
    expect(summary.gross_cents).toBe(sum('payment'));
    expect(summary.refunded_cents).toBe(sum('refund'));
  });
  it('lead of the ancestor T sees Music and Sports, not the no-team event', async () => {
    const { w, eM, eS, eN } = await setup();
    const { items, summary } = await allLedger(w, w.la.token);
    expect(new Set(items.map((i) => i.order_id))).toEqual(new Set([eM.orderId, eS.orderId]));
    expect(items.some((i) => i.order_id === eN.orderId)).toBe(false);
    expect(summary).toEqual({ gross_cents: 6000, refunded_cents: 0, net_cents: 6000, fees_cents: 0, tax_cents: 0 });
  });
  it('lead of no events: 200 empty zeros', async () => {
    const { w } = await setup();
    // TMJ lead has no events; build a fresh lead of an empty team
    const r = await led(w, w.ls.token);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1); // Sports event
    const w2 = await mkWorld(srv.baseUrl);
    const r2 = await led(w2, w2.ls.token);
    expect(r2.status).toBe(200);
    expect(r2.body.items).toEqual([]);
    expect(r2.body.summary).toEqual({ gross_cents: 0, refunded_cents: 0, net_cents: 0, fees_cents: 0, tax_cents: 0 });
  });
  it('lead cursor does not replay for another actor; removed lead gets 403 at once', async () => {
    const { w } = await setup();
    const p1 = await led(w, w.la.token, '?limit=1');
    expect(p1.body.next_cursor).toBeTruthy();
    const replay = await led(w, w.lm.token, `?limit=1&cursor=${p1.body.next_cursor}`);
    expect([400, 403]).toContain(replay.status);
    expect((await rmTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.lm.user.id)).status).toBe(204);
    errIs(await led(w, w.lm.token), 403, 'forbidden');
  });
});
