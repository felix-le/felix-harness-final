import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, addMember } from './helpers/orgs.js';
import { mkSale, placeOrder, remainingOf } from './helpers/orders-create.js';
import { mkPending, payOrder, getOrder, OK_CARD, DECLINE_CARD } from './helpers/pay-cancel-expiry.js';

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

describe('pay (R78-R82, R145)', () => {
  it('200 paid order, one ticket per unit, one payment ledger entry, last4 only', async () => {
    const p = await mkPending(srv.baseUrl, 3, 2500);
    const r = await payOrder(srv.baseUrl, p.buyer.token, p.order.id);
    expect(r.status).toBe(200);
    expect(r.body.order.status).toBe('paid');
    expect(r.body.order.card_last4).toBe('4242');
    expect(r.body.order.paid_at).not.toBeNull();
    expect(r.body.tickets).toHaveLength(3);
    expect(r.body.tickets[0]).toMatchObject({ order_id: p.order.id, holder_email: p.buyer.email, status: 'valid', price_cents: 2500, ticket_type_name: p.types[0].name });
    expect(r.body.tickets[0].code.length).toBeGreaterThanOrEqual(32);
    expect(JSON.stringify(r.body)).not.toContain(OK_CARD);
    const l = await pool.query(`SELECT type, amount_cents::int AS a, org_id FROM ledger_entries WHERE order_id = $1`, [p.order.id]);
    expect(l.rows).toEqual([{ type: 'payment', a: 7500, org_id: p.org.id }]);
    const tt = await pool.query(`SELECT sold_qty FROM ticket_types WHERE id = $1`, [p.ttId]);
    expect(tt.rows[0].sold_qty).toBe(3);
    const col = await pool.query(`SELECT count(*)::int AS n FROM webhook_events WHERE org_id = $1 AND type = 'order.paid'`, [p.org.id]);
    expect(col.rows[0].n).toBe(1);
  });
  it('402 on declined card, order stays pending, nothing written', async () => {
    const p = await mkPending(srv.baseUrl);
    isErr(await payOrder(srv.baseUrl, p.buyer.token, p.order.id, DECLINE_CARD), 402, 'payment_declined');
    expect((await getOrder(srv.baseUrl, p.buyer.token, p.order.id)).body.order.status).toBe('pending');
    const l = await pool.query(`SELECT 1 FROM ledger_entries WHERE order_id = $1`, [p.order.id]);
    expect(l.rowCount).toBe(0);
    expect((await payOrder(srv.baseUrl, p.buyer.token, p.order.id)).status).toBe(200);
  });
  it('400 invalid_card for any other value or type', async () => {
    const p = await mkPending(srv.baseUrl);
    for (const c of ['4111111111111111', '', 4242424242424242, null, ' 4242424242424242'])
      isErr(await payOrder(srv.baseUrl, p.buyer.token, p.order.id, c), 400, 'invalid_card');
    isErr(await request(srv.baseUrl, 'POST', `/api/orders/${p.order.id}/pay`, { token: p.buyer.token }), 400, 'invalid_card');
  });
  it('check order: 404 -> 403 -> 400 -> 409 -> 402', async () => {
    const p = await mkPending(srv.baseUrl);
    const stranger = await mkUser(srv.baseUrl);
    isErr(await payOrder(srv.baseUrl, stranger.token, p.order.id, 'bad'), 404, 'not_found');
    isErr(await payOrder(srv.baseUrl, p.buyer.token, 'ord_nope', 'bad'), 404, 'not_found');
    isErr(await payOrder(srv.baseUrl, p.owner.token, p.order.id, 'bad'), 403, 'forbidden');
    isErr(await payOrder(srv.baseUrl, p.buyer.token, p.order.id, 'bad'), 400, 'invalid_card');
    expect((await payOrder(srv.baseUrl, p.buyer.token, p.order.id)).status).toBe(200);
    isErr(await payOrder(srv.baseUrl, p.buyer.token, p.order.id, 'bad'), 400, 'invalid_card');
    isErr(await payOrder(srv.baseUrl, p.buyer.token, p.order.id, DECLINE_CARD), 409, 'invalid_order_state');
    isErr(await payOrder(srv.baseUrl, undefined, p.order.id), 401, 'unauthenticated');
  });
  it('staff of the org is 403, not 404', async () => {
    const p = await mkPending(srv.baseUrl);
    const staff = await mkUser(srv.baseUrl);
    expect((await addMember(srv.baseUrl, p.owner.token, p.org.id, staff.email, 'staff')).status).toBe(201);
    isErr(await payOrder(srv.baseUrl, staff.token, p.order.id), 403, 'forbidden');
  });
  it('409 when past expires_at even before the sweeper ran; units stay free', async () => {
    const p = await mkPending(srv.baseUrl, 2);
    await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [p.order.id]);
    isErr(await payOrder(srv.baseUrl, p.buyer.token, p.order.id), 409, 'invalid_order_state');
    isErr(await payOrder(srv.baseUrl, p.buyer.token, p.order.id, DECLINE_CARD), 409, 'invalid_order_state');
    expect((await getOrder(srv.baseUrl, p.buyer.token, p.order.id)).body.order.status).toBe('expired');
    expect(await remainingOf(srv.baseUrl, p.event.id, p.ttId)).toBe(20);
  });
  it('parallel double-pay: exactly one 200, one ticket set, one ledger entry, ledger balanced', async () => {
    const p = await mkPending(srv.baseUrl, 4, 1000);
    const rs = await Promise.all(Array.from({ length: 12 }, () => payOrder(srv.baseUrl, p.buyer.token, p.order.id)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of rs.filter((r) => r.status !== 200)) isErr(r, 409, 'invalid_order_state');
    const t = await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE order_id = $1`, [p.order.id]);
    expect(t.rows[0].n).toBe(4);
    const l = await pool.query(`SELECT count(*)::int AS n FROM ledger_entries WHERE order_id = $1 AND type = 'payment'`, [p.order.id]);
    expect(l.rows[0].n).toBe(1);
    const bal = await pool.query(
      `SELECT (SELECT COALESCE(sum(amount_cents),0) FROM ledger_entries WHERE org_id = $1 AND type = 'payment')::int AS g,
              (SELECT COALESCE(sum(total_cents),0) FROM orders WHERE org_id = $1 AND paid_at IS NOT NULL)::int AS o`,
      [p.org.id],
    );
    expect(bal.rows[0].g).toBe(bal.rows[0].o);
    expect(bal.rows[0].g).toBe(4000);
    const tt = await pool.query(`SELECT sold_qty FROM ticket_types WHERE id = $1`, [p.ttId]);
    expect(tt.rows[0].sold_qty).toBe(4);
  });
  it('parallel pay and cancel race: exactly one wins, state consistent', async () => {
    const p = await mkPending(srv.baseUrl, 2, 1000);
    const [a, b] = await Promise.all([payOrder(srv.baseUrl, p.buyer.token, p.order.id), request(srv.baseUrl, 'POST', `/api/orders/${p.order.id}/cancel`, { token: p.buyer.token })]);
    expect([a.status, b.status].filter((s) => s === 200)).toHaveLength(1);
    expect([a.status, b.status].filter((s) => s === 409)).toHaveLength(1);
    const o = (await getOrder(srv.baseUrl, p.buyer.token, p.order.id)).body;
    if (a.status === 200) {
      expect(o.order.status).toBe('paid');
      expect(o.tickets).toHaveLength(2);
    } else {
      expect(o.order.status).toBe('cancelled');
      expect(o.tickets).toHaveLength(0);
      expect((await pool.query(`SELECT 1 FROM ledger_entries WHERE order_id = $1`, [p.order.id])).rowCount).toBe(0);
    }
  });
  it('ledger entries are append-only', async () => {
    const p = await mkPending(srv.baseUrl);
    await payOrder(srv.baseUrl, p.buyer.token, p.order.id);
    await expect(pool.query(`UPDATE ledger_entries SET amount_cents = 1 WHERE order_id = $1`, [p.order.id])).rejects.toThrow();
    await expect(pool.query(`DELETE FROM ledger_entries WHERE order_id = $1`, [p.order.id])).rejects.toThrow();
  });
  it('free order has no ledger entry and cannot be paid again', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 0 }]);
    const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }]);
    expect(r.body.order.status).toBe('paid');
    isErr(await payOrder(srv.baseUrl, s.buyer.token, r.body.order.id), 409, 'invalid_order_state');
    expect((await pool.query(`SELECT 1 FROM ledger_entries WHERE order_id = $1`, [r.body.order.id])).rowCount).toBe(0);
  });
  it('ticket codes are unique across many tickets (I18)', async () => {
    const p = await mkPending(srv.baseUrl, 10, 100, 1000);
    const r = await payOrder(srv.baseUrl, p.buyer.token, p.order.id);
    expect(new Set(r.body.tickets.map((t: any) => t.code)).size).toBe(10);
  });
});
