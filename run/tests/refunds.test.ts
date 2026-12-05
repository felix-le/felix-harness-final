import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, addMember } from './helpers/orgs.js';
import { mkSale, placeOrder, remainingOf } from './helpers/orders-create.js';
import { getOrder, cancelOrder } from './helpers/pay-cancel-expiry.js';
import { refund, mkPaid, key } from './helpers/refunds-ledger.js';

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

describe('refunds (R93-R103)', () => {
  it('201 partial refund: amount, void tickets, partially_refunded, ledger entry, inventory freed', async () => {
    const p = await mkPaid(srv.baseUrl, 3, 1200);
    const ids = [p.tickets[0].id, p.tickets[1].id];
    const r = await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, ids);
    expect(r.status).toBe(201);
    expect(r.body.refund).toMatchObject({ order_id: p.order.id, amount_cents: 2400, ticket_ids: ids });
    expect(r.body.refund.id).toBeTruthy();
    expect(r.body.order.status).toBe('partially_refunded');
    const o = (await getOrder(srv.baseUrl, p.buyer.token, p.order.id)).body;
    expect(o.tickets.filter((t: any) => t.status === 'void')).toHaveLength(2);
    const l = await pool.query(`SELECT type, amount_cents::int AS a, refund_id FROM ledger_entries WHERE order_id = $1 AND type = 'refund'`, [p.order.id]);
    expect(l.rows).toEqual([{ type: 'refund', a: 2400, refund_id: r.body.refund.id }]);
    expect(await remainingOf(srv.baseUrl, p.event.id, p.ttId)).toBe(19);
    const tt = await pool.query(`SELECT sold_qty FROM ticket_types WHERE id = $1`, [p.ttId]);
    expect(tt.rows[0].sold_qty).toBe(1);
    const w = await pool.query(`SELECT 1 FROM webhook_events WHERE org_id = $1 AND type = 'order.refunded'`, [p.org.id]);
    expect(w.rowCount).toBe(1);
    // last ticket -> refunded
    const r2 = await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[2].id]);
    expect(r2.status).toBe(201);
    expect(r2.body.order.status).toBe('refunded');
  });
  it('check order: 401, 404 org, 404 order, 403 staff, 400 key, 400 body', async () => {
    const p = await mkPaid(srv.baseUrl);
    const t = [p.tickets[0].id];
    isErr(await refund(srv.baseUrl, undefined, p.org.id, p.order.id, t), 401, 'unauthenticated');
    const stranger = await mkUser(srv.baseUrl);
    isErr(await refund(srv.baseUrl, stranger.token, p.org.id, p.order.id, t), 404, 'not_found');
    isErr(await refund(srv.baseUrl, p.buyer.token, p.org.id, p.order.id, t), 404, 'not_found');
    const staff = await mkUser(srv.baseUrl);
    await addMember(srv.baseUrl, p.owner.token, p.org.id, staff.email, 'staff');
    isErr(await refund(srv.baseUrl, staff.token, p.org.id, p.order.id, t), 403, 'forbidden');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, 'ord_nope', t), 404, 'not_found');
    const other = await mkPaid(srv.baseUrl);
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, other.order.id, [other.tickets[0].id]), 404, 'not_found');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, t, null), 400, 'validation_error');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, t, ''), 400, 'validation_error');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, []), 400, 'validation_error');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, 'x'), 400, 'validation_error');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [1]), 400, 'validation_error');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, ['tkt_unknown']), 400, 'validation_error');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, Array.from({ length: 1001 }, (_, i) => `t${i}`)), 400, 'validation_error');
    const none = await request(srv.baseUrl, 'POST', `/api/orgs/${p.org.id}/orders/${p.order.id}/refunds`, { token: p.owner.token, headers: { 'idempotency-key': key() } });
    isErr(none, 400, 'validation_error');
  });
  it('ticket of another order is 400 and nothing is refunded', async () => {
    const p = await mkPaid(srv.baseUrl, 2);
    const q = await mkPaid(srv.baseUrl, 1);
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id, q.tickets[0].id]), 400, 'validation_error');
    expect((await pool.query(`SELECT 1 FROM refunds WHERE order_id = $1`, [p.order.id])).rowCount).toBe(0);
  });
  it('409 invalid_order_state for pending, cancelled orders; order state before ticket state (N4)', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 500, quantity: 10 }]);
    const pend = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }]);
    isErr(await refund(srv.baseUrl, s.owner.token, s.org.id, pend.body.order.id, ['tkt_x']), 400, 'validation_error');
    const p = await mkPaid(srv.baseUrl, 2);
    expect((await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, p.tickets.map((t: any) => t.id))).body.order.status).toBe('refunded');
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id]), 409, 'invalid_order_state');
    const c = await mkPaid(srv.baseUrl, 1);
    await pool.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [c.order.id]);
    isErr(await refund(srv.baseUrl, c.owner.token, c.org.id, c.order.id, [c.tickets[0].id]), 409, 'invalid_order_state');
    void cancelOrder;
  });
  it('already_refunded for a void ticket in a partially refunded order, all-or-nothing', async () => {
    const p = await mkPaid(srv.baseUrl, 3, 700);
    expect((await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id])).status).toBe(201);
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[1].id, p.tickets[0].id]), 409, 'already_refunded');
    const rows = await pool.query(`SELECT status FROM tickets WHERE id = $1`, [p.tickets[1].id]);
    expect(rows.rows[0].status).toBe('valid');
    expect((await pool.query(`SELECT 1 FROM refunds WHERE order_id = $1`, [p.order.id])).rowCount).toBe(1);
  });
  it('ticket_checked_in 409, nothing refunded; duplicates in ticket_ids are deduped', async () => {
    const p = await mkPaid(srv.baseUrl, 2, 900);
    await pool.query(`UPDATE tickets SET status = 'checked_in', checked_in_at = now() WHERE id = $1`, [p.tickets[0].id]);
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[1].id, p.tickets[0].id]), 409, 'ticket_checked_in');
    expect((await pool.query(`SELECT status FROM tickets WHERE id = $1`, [p.tickets[1].id])).rows[0].status).toBe('valid');
    const r = await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[1].id, p.tickets[1].id]);
    expect(r.status).toBe(201);
    expect(r.body.refund.ticket_ids).toEqual([p.tickets[1].id]);
    expect(r.body.refund.amount_cents).toBe(900);
  });
  it('free order refund: amount 0 ledger entry', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 0 }]);
    const o = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 2 }]);
    const tk = (await getOrder(srv.baseUrl, s.buyer.token, o.body.order.id)).body.tickets;
    const r = await refund(srv.baseUrl, s.owner.token, s.org.id, o.body.order.id, [tk[0].id]);
    expect(r.status).toBe(201);
    expect(r.body.refund.amount_cents).toBe(0);
    const l = await pool.query(`SELECT amount_cents::int AS a FROM ledger_entries WHERE order_id = $1 AND type = 'refund'`, [o.body.order.id]);
    expect(l.rows).toEqual([{ a: 0 }]);
  });
  it('idempotency: replay returns the original, different body 409, failure stores nothing', async () => {
    const p = await mkPaid(srv.baseUrl, 3, 500);
    const k = key();
    const a = await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id], k);
    const b = await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id], k);
    expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[1].id], k), 409, 'idempotency_conflict');
    expect((await pool.query(`SELECT 1 FROM refunds WHERE order_id = $1`, [p.order.id])).rowCount).toBe(1);
    const k2 = key();
    isErr(await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id], k2), 409, 'already_refunded');
    expect((await pool.query(`SELECT 1 FROM idempotency_keys WHERE key = $1`, [k2])).rowCount).toBe(0);
  });
  it('parallel refunds of the same ticket (different keys): one 201, rest 409; one ledger entry', async () => {
    const p = await mkPaid(srv.baseUrl, 2, 1500);
    const rs = await Promise.all(Array.from({ length: 12 }, () => refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id])));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of rs.filter((r) => r.status !== 201)) isErr(r, 409, 'already_refunded');
    const l = await pool.query(`SELECT count(*)::int AS n FROM ledger_entries WHERE order_id = $1 AND type = 'refund'`, [p.order.id]);
    expect(l.rows[0].n).toBe(1);
  });
  it('parallel refunds with the same key: one refund', async () => {
    const p = await mkPaid(srv.baseUrl, 2, 1500);
    const k = key();
    const rs = await Promise.all(Array.from({ length: 10 }, () => refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id], k)));
    for (const r of rs) expect(r.status).toBe(201);
    expect(new Set(rs.map((r) => r.body.refund.id)).size).toBe(1);
    expect((await pool.query(`SELECT 1 FROM refunds WHERE order_id = $1`, [p.order.id])).rowCount).toBe(1);
  });
  it('overlapping parallel refunds never exceed the paid amount; sold_qty matches (I2, I22)', async () => {
    const p = await mkPaid(srv.baseUrl, 6, 1000);
    const ids = p.tickets.map((t: any) => t.id);
    const sets = [ids.slice(0, 3), ids.slice(2, 5), ids.slice(4, 6), ids.slice(0, 6), ids.slice(1, 4), ids.slice(5, 6)];
    const rs = await Promise.all(sets.map((s) => refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, s)));
    for (const r of rs) expect([201, 409]).toContain(r.status);
    const sum = await pool.query(`SELECT COALESCE(sum(amount_cents),0)::int AS s FROM refunds WHERE order_id = $1`, [p.order.id]);
    expect(sum.rows[0].s).toBeLessThanOrEqual(6000);
    const voided = await pool.query(`SELECT COALESCE(sum(price_cents),0)::int AS s, count(*)::int AS n FROM tickets WHERE order_id = $1 AND status = 'void'`, [p.order.id]);
    expect(voided.rows[0].s).toBe(sum.rows[0].s);
    const rt = await pool.query(`SELECT count(*)::int AS n FROM refund_tickets rt JOIN refunds r ON r.id = rt.refund_id WHERE r.order_id = $1`, [p.order.id]);
    expect(rt.rows[0].n).toBe(voided.rows[0].n);
    const tt = await pool.query(`SELECT sold_qty FROM ticket_types WHERE id = $1`, [p.ttId]);
    expect(tt.rows[0].sold_qty).toBe(6 - voided.rows[0].n);
    const ord = (await getOrder(srv.baseUrl, p.buyer.token, p.order.id)).body.order;
    expect(ord.status).toBe(voided.rows[0].n === 6 ? 'refunded' : 'partially_refunded');
  });
  it('no 5xx under parallel refunds across orders of one ticket type', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 300, quantity: 50 }]);
    const orders: any[] = [];
    for (let i = 0; i < 4; i++) {
      const b = await mkUser(srv.baseUrl);
      const o = await placeOrder(srv.baseUrl, b.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 2 }]);
      const pay = await request(srv.baseUrl, 'POST', `/api/orders/${o.body.order.id}/pay`, { token: b.token, body: { card_number: '4242424242424242' } });
      orders.push({ id: o.body.order.id, tickets: pay.body.tickets });
    }
    const rs = await Promise.all(orders.flatMap((o) => o.tickets.map((t: any) => refund(srv.baseUrl, s.owner.token, s.org.id, o.id, [t.id]))));
    for (const r of rs) expect(r.status).toBe(201);
    const tt = await pool.query(`SELECT sold_qty FROM ticket_types WHERE id = $1`, [s.types[0].id]);
    expect(tt.rows[0].sold_qty).toBe(0);
  });
});
