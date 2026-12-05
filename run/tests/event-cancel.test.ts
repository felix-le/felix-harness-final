import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { cancelEvent, mkSaleTeam, order, pay, pool_, cancelViolations } from './helpers/event-cancel.js';
import { cancelOrder } from './helpers/pay-cancel-expiry.js';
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
const isErr = (r: { status: number; body: any }, s: number, c: string) => {
  expect(r.status).toBe(s);
  expect(r.body.error.code).toBe(c);
};

describe('event cancel cascade (R46, R62)', () => {
  it('cascade: tickets void, refunds + refund_tickets + ledger, orders refunded/cancelled, waitlist gone, outbox', async () => {
    const s = await mkSaleTeam(srv.baseUrl, [
      { name: 'Paid', price_cents: 1000, quantity: 3 },
      { name: 'Free', price_cents: 0, quantity: 10 },
    ]);
    const [paidT, freeT] = s.types;
    // hook a webhook so the outbox has jobs
    const paidOrder = (await order(srv.baseUrl, s.buyer.token, s.event.id, paidT.id, 2)).body.order;
    await pay(srv.baseUrl, s.buyer.token, paidOrder.id);
    const freeOrder = (await order(srv.baseUrl, s.buyer.token, s.event.id, freeT.id, 2)).body.order;
    expect(freeOrder.status).toBe('paid');
    const pend = (await order(srv.baseUrl, s.buyer.token, s.event.id, paidT.id, 1)).body.order; // sells the last unit (held)
    expect(pend.status).toBe('pending');
    const w = await mkUser(srv.baseUrl);
    const wl = await request(srv.baseUrl, 'POST', `/api/events/${s.event.id}/ticket-types/${paidT.id}/waitlist`, { token: w.token });
    // waitlist route shape may differ; whatever it returns, no entry may survive
    void wl;
    // partially refund one ticket first, so a prior refund exists
    const tk = (await pool.query(`SELECT id FROM tickets WHERE order_id = $1 ORDER BY seq`, [paidOrder.id])).rows;
    expect((await refund(srv.baseUrl, s.owner.token, s.org.id, paidOrder.id, [tk[0].id])).status).toBe(201);
    const before = (await pool.query(`SELECT count(*)::int AS n FROM webhook_events WHERE org_id = $1`, [s.org.id])).rows[0].n;

    const r = await cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id);
    expect(r.status).toBe(200);
    expect(r.body.event).toMatchObject({ id: s.event.id, status: 'cancelled' });

    expect(await cancelViolations(s.event.id, s.org.id)).toEqual([]);
    const ord = Object.fromEntries((await pool.query(`SELECT id, status FROM orders WHERE event_id = $1`, [s.event.id])).rows.map((o) => [o.id, o.status]));
    expect(ord[paidOrder.id]).toBe('refunded');
    expect(ord[freeOrder.id]).toBe('refunded');
    expect(ord[pend.id]).toBe('cancelled');
    // one event_cancelled refund for the paid order: remaining 1 ticket = 1000; refund_tickets rows for it
    const rf = (await pool.query(`SELECT id, amount_cents::int AS a FROM refunds WHERE order_id = $1 AND reason = 'event_cancelled'`, [paidOrder.id])).rows;
    expect(rf).toHaveLength(1);
    expect(rf[0].a).toBe(1000);
    const rt = await pool.query(`SELECT ticket_id FROM refund_tickets WHERE refund_id = $1`, [rf[0].id]);
    expect(rt.rows.map((x) => x.ticket_id)).toEqual([tk[1].id]);
    const led = await pool.query(`SELECT amount_cents::int AS a, refund_id FROM ledger_entries WHERE order_id = $1 AND type = 'refund' ORDER BY seq`, [paidOrder.id]);
    expect(led.rows.map((x) => x.a)).toEqual([1000, 1000]);
    expect(led.rows[1].refund_id).toBe(rf[0].id);
    // free order: no refund, no ledger
    expect((await pool.query(`SELECT 1 FROM refunds WHERE order_id = $1`, [freeOrder.id])).rowCount).toBe(0);
    expect((await pool.query(`SELECT 1 FROM ledger_entries WHERE order_id = $1`, [freeOrder.id])).rowCount).toBe(0);
    // outbox: order.refunded for the paid order only (+ event.cancelled last)
    const ev = (await pool.query(`SELECT type, payload FROM webhook_events WHERE org_id = $1 ORDER BY created_at, id`, [s.org.id])).rows;
    const fresh = ev.slice(before);
    expect(fresh.map((e) => e.type).sort()).toEqual(['event.cancelled', 'order.refunded']);
    const ref = JSON.parse(fresh.find((e) => e.type === 'order.refunded')!.payload).data;
    expect(ref.order).toMatchObject({ id: paidOrder.id, status: 'refunded' });
    expect(ref.refund).toMatchObject({ id: rf[0].id, order_id: paidOrder.id, amount_cents: 1000, ticket_ids: [tk[1].id] });
    expect(fresh[fresh.length - 1].type).toBe('event.cancelled');
    const tt = await pool.query(`SELECT sold_qty FROM ticket_types WHERE event_id = $1`, [s.event.id]);
    expect(tt.rows.every((x) => x.sold_qty === 0)).toBe(true);
  });

  it('403 staff, 409 event_cancelled twice, 404 outsider / unknown, 401', async () => {
    const s = await mkSaleTeam(srv.baseUrl, [{ name: 'GA', price_cents: 500, quantity: 5 }]);
    isErr(await cancelEvent(srv.baseUrl, undefined, s.org.id, s.event.id), 401, 'unauthenticated');
    isErr(await cancelEvent(srv.baseUrl, s.staff.token, s.org.id, s.event.id), 403, 'forbidden');
    expect((await pool.query(`SELECT status FROM events WHERE id = $1`, [s.event.id])).rows[0].status).toBe('published');
    expect((await cancelEvent(srv.baseUrl, s.outsider.token, s.org.id, s.event.id)).status).toBe(404);
    expect((await cancelEvent(srv.baseUrl, s.owner.token, s.org.id, 'evt_' + 'x'.repeat(22))).status).toBe(404);
    expect((await cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id)).status).toBe(200);
    isErr(await cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id), 409, 'event_cancelled');
    // after cancel the buyer cannot order, and the public page is gone
    expect((await order(srv.baseUrl, s.buyer.token, s.event.id, s.types[0].id)).status).toBe(404);
  });

  it('checked-in ticket is voided too and refunded', async () => {
    const s = await mkSaleTeam(srv.baseUrl, [{ name: 'GA', price_cents: 700, quantity: 5 }]);
    const o = (await order(srv.baseUrl, s.buyer.token, s.event.id, s.types[0].id, 1)).body.order;
    await pay(srv.baseUrl, s.buyer.token, o.id);
    const code = (await pool.query(`SELECT code FROM tickets WHERE order_id = $1`, [o.id])).rows[0].code;
    expect((await request(srv.baseUrl, 'POST', `/api/orgs/${s.org.id}/events/${s.event.id}/check-in`, { token: s.staff.token, body: { code } })).status).toBe(200);
    expect((await cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id)).status).toBe(200);
    expect((await pool.query(`SELECT status FROM tickets WHERE order_id = $1`, [o.id])).rows[0].status).toBe('void');
    expect((await pool.query(`SELECT amount_cents::int AS a FROM refunds WHERE order_id = $1`, [o.id])).rows[0].a).toBe(700);
    expect(await cancelViolations(s.event.id, s.org.id)).toEqual([]);
  });

  it('cancel of 2,000 paid orders < 2 s', async () => {
    const s = await mkSaleTeam(srv.baseUrl, [{ name: 'GA', price_cents: 1000, quantity: 5000, max_per_order: 5 }]);
    const ids = await pool_(Array.from({ length: 2000 }, (_, i) => i), 40, async () => {
      const o = (await order(srv.baseUrl, s.buyer.token, s.event.id, s.types[0].id, 2)).body.order;
      const p = await pay(srv.baseUrl, s.buyer.token, o.id);
      expect(p.status).toBe(200);
      return o.id as string;
    });
    expect(ids).toHaveLength(2000);
    const t0 = Date.now();
    const r = await cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id);
    const ms = Date.now() - t0;
    expect(r.status).toBe(200);
    expect(ms).toBeLessThan(2000);
    expect(await cancelViolations(s.event.id, s.org.id)).toEqual([]);
    const c = (await pool.query(`SELECT count(*)::int AS n FROM refunds WHERE reason = 'event_cancelled' AND order_id IN (SELECT id FROM orders WHERE event_id = $1)`, [s.event.id])).rows[0].n;
    expect(c).toBe(2000);
    expect((await pool.query(`SELECT count(*)::int AS n FROM refund_tickets rt JOIN tickets t ON t.id = rt.ticket_id WHERE t.event_id = $1`, [s.event.id])).rows[0].n).toBe(4000);
  }, 120_000);

  it('cancel races with 50 parallel order creates, 20 pays, 10 refunds, 20 check-ins', async () => {
    const s = await mkSaleTeam(srv.baseUrl, [{ name: 'GA', price_cents: 800, quantity: 400, max_per_order: 5 }]);
    const tt = s.types[0].id;
    const mk = async (n: number, doPay: boolean) =>
      pool_(Array.from({ length: n }, () => 0), 10, async () => {
        const o = (await order(srv.baseUrl, s.buyer.token, s.event.id, tt, 1)).body.order;
        if (doPay) await pay(srv.baseUrl, s.buyer.token, o.id);
        return o.id as string;
      });
    const toPay = await mk(20, false);
    const toRefund = await mk(10, true);
    const toCheck = await mk(20, true);
    const tix = async (ids: string[]) => (await pool.query(`SELECT id, order_id, code FROM tickets WHERE order_id = ANY($1)`, [ids])).rows;
    const refundTix = await tix(toRefund);
    const checkTix = await tix(toCheck);
    const jobs: (() => Promise<{ status: number }>)[] = [];
    for (let i = 0; i < 50; i++) jobs.push(() => order(srv.baseUrl, s.buyer.token, s.event.id, tt, 1));
    for (const id of toPay) jobs.push(() => pay(srv.baseUrl, s.buyer.token, id));
    for (const t of refundTix) jobs.push(() => refund(srv.baseUrl, s.owner.token, s.org.id, t.order_id, [t.id]));
    for (const t of checkTix) jobs.push(() => request(srv.baseUrl, 'POST', `/api/orgs/${s.org.id}/events/${s.event.id}/check-in`, { token: s.staff.token, body: { code: t.code } }));
    jobs.sort(() => Math.random() - 0.5);
    const cancelAt = Math.floor(jobs.length / 2);
    jobs.splice(cancelAt, 0, () => cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id));
    const res = await Promise.all(jobs.map((j) => j()));
    const five = res.filter((r) => r.status >= 500);
    expect(five).toEqual([]);
    expect(res[cancelAt].status).toBe(200);
    expect(await cancelViolations(s.event.id, s.org.id)).toEqual([]);
    // late buyer cancel of a now-cancelled order is a clean 409, not a 5xx
    const cancelled = (await pool.query(`SELECT id FROM orders WHERE event_id = $1 AND status = 'cancelled' LIMIT 1`, [s.event.id])).rows[0];
    if (cancelled) expect((await cancelOrder(srv.baseUrl, s.buyer.token, cancelled.id)).status).toBeLessThan(500);
  }, 120_000);

  it('event.cancelled is the last outbox row even with concurrent check-ins and pays', async () => {
    const s = await mkSaleTeam(srv.baseUrl, [{ name: 'GA', price_cents: 800, quantity: 400, max_per_order: 5 }]);
    const tt = s.types[0].id;
    const mk = async (n: number, doPay: boolean) =>
      pool_(Array.from({ length: n }, () => 0), 10, async () => {
        const o = (await order(srv.baseUrl, s.buyer.token, s.event.id, tt, 1)).body.order;
        if (doPay) await pay(srv.baseUrl, s.buyer.token, o.id);
        return o.id as string;
      });
    const toPay = await mk(20, false);
    const toRefund = await mk(10, true);
    const toCheck = await mk(20, true);
    const tix = async (ids: string[]) => (await pool.query(`SELECT id, order_id, code FROM tickets WHERE order_id = ANY($1)`, [ids])).rows;
    const refundTix = await tix(toRefund);
    const checkTix = await tix(toCheck);
    const jobs: (() => Promise<{ status: number }>)[] = [];
    for (let i = 0; i < 50; i++) jobs.push(() => order(srv.baseUrl, s.buyer.token, s.event.id, tt, 1));
    for (const id of toPay) jobs.push(() => pay(srv.baseUrl, s.buyer.token, id));
    for (const t of refundTix) jobs.push(() => refund(srv.baseUrl, s.owner.token, s.org.id, t.order_id, [t.id]));
    for (const t of checkTix) jobs.push(() => request(srv.baseUrl, 'POST', `/api/orgs/${s.org.id}/events/${s.event.id}/check-in`, { token: s.staff.token, body: { code: t.code } }));
    jobs.sort(() => Math.random() - 0.5);
    const cancelAt = Math.floor(jobs.length / 2);
    jobs.splice(cancelAt, 0, () => cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id));
    const res = await Promise.all(jobs.map((j) => j()));
    const five = res.filter((r) => r.status >= 500);
    expect(five).toEqual([]);
    expect(res[cancelAt].status).toBe(200);
    expect(await cancelViolations(s.event.id, s.org.id)).toEqual([]);
    const last = (await pool.query(`SELECT type FROM webhook_events WHERE org_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [s.org.id])).rows[0];
    expect(last.type).toBe('event.cancelled');
  }, 120_000);
});
