import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, addMember } from './helpers/orgs.js';
import { remainingOf } from './helpers/orders-create.js';
import { mkPending, payOrder, cancelOrder, getOrder } from './helpers/pay-cancel-expiry.js';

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

describe('cancel (R83-R85)', () => {
  it('200 cancels pending, releases inventory immediately, shape {order}', async () => {
    const p = await mkPending(srv.baseUrl, 5);
    expect(await remainingOf(srv.baseUrl, p.event.id, p.ttId)).toBe(15);
    const r = await cancelOrder(srv.baseUrl, p.buyer.token, p.order.id);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(['order']);
    expect(r.body.order.status).toBe('cancelled');
    expect(await remainingOf(srv.baseUrl, p.event.id, p.ttId)).toBe(20);
  });
  it('409 when not pending (paid, cancelled, expired)', async () => {
    const a = await mkPending(srv.baseUrl);
    await payOrder(srv.baseUrl, a.buyer.token, a.order.id);
    isErr(await cancelOrder(srv.baseUrl, a.buyer.token, a.order.id), 409, 'invalid_order_state');
    const b = await mkPending(srv.baseUrl);
    await cancelOrder(srv.baseUrl, b.buyer.token, b.order.id);
    isErr(await cancelOrder(srv.baseUrl, b.buyer.token, b.order.id), 409, 'invalid_order_state');
    isErr(await payOrder(srv.baseUrl, b.buyer.token, b.order.id), 409, 'invalid_order_state');
    const c = await mkPending(srv.baseUrl);
    await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [c.order.id]);
    isErr(await cancelOrder(srv.baseUrl, c.buyer.token, c.order.id), 409, 'invalid_order_state');
  });
  it('404 stranger / unknown, 403 owner and staff, 401 anon', async () => {
    const p = await mkPending(srv.baseUrl);
    const stranger = await mkUser(srv.baseUrl);
    const staff = await mkUser(srv.baseUrl);
    await addMember(srv.baseUrl, p.owner.token, p.org.id, staff.email, 'staff');
    isErr(await cancelOrder(srv.baseUrl, stranger.token, p.order.id), 404, 'not_found');
    isErr(await cancelOrder(srv.baseUrl, p.buyer.token, 'ord_nope'), 404, 'not_found');
    isErr(await cancelOrder(srv.baseUrl, p.owner.token, p.order.id), 403, 'forbidden');
    isErr(await cancelOrder(srv.baseUrl, staff.token, p.order.id), 403, 'forbidden');
    isErr(await cancelOrder(srv.baseUrl, undefined, p.order.id), 401, 'unauthenticated');
    expect((await getOrder(srv.baseUrl, p.buyer.token, p.order.id)).body.order.status).toBe('pending');
  });
  it('parallel cancels: exactly one 200', async () => {
    const p = await mkPending(srv.baseUrl, 3);
    const rs = await Promise.all(Array.from({ length: 8 }, () => cancelOrder(srv.baseUrl, p.buyer.token, p.order.id)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await remainingOf(srv.baseUrl, p.event.id, p.ttId)).toBe(20);
  });
});

describe('order read and lists (R86-R90)', () => {
  it('GET order: buyer, owner, staff see {order, tickets}; stranger 404', async () => {
    const p = await mkPending(srv.baseUrl, 2);
    const staff = await mkUser(srv.baseUrl);
    await addMember(srv.baseUrl, p.owner.token, p.org.id, staff.email, 'staff');
    await payOrder(srv.baseUrl, p.buyer.token, p.order.id);
    for (const t of [p.buyer.token, p.owner.token, staff.token]) {
      const r = await getOrder(srv.baseUrl, t, p.order.id);
      expect(r.status).toBe(200);
      expect(r.body.order.status).toBe('paid');
      expect(r.body.tickets).toHaveLength(2);
    }
    const stranger = await mkUser(srv.baseUrl);
    isErr(await getOrder(srv.baseUrl, stranger.token, p.order.id), 404, 'not_found');
    isErr(await getOrder(srv.baseUrl, p.buyer.token, 'nope'), 404, 'not_found');
    isErr(await getOrder(srv.baseUrl, undefined, p.order.id), 401, 'unauthenticated');
  });
  it('pending past expiry reads as expired', async () => {
    const p = await mkPending(srv.baseUrl);
    await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [p.order.id]);
    expect((await getOrder(srv.baseUrl, p.buyer.token, p.order.id)).body.order.status).toBe('expired');
  });
  it('GET /api/me/orders: caller only, paginated oldest first', async () => {
    const p = await mkPending(srv.baseUrl, 1);
    const ids = [p.order.id];
    for (let i = 0; i < 2; i++) {
      const r = await request(srv.baseUrl, 'POST', `/api/events/${p.event.id}/orders`, { token: p.buyer.token, headers: { 'idempotency-key': `k-${i}-${p.order.id}` }, body: { items: [{ ticket_type_id: p.ttId, quantity: 1 }] } });
      ids.push(r.body.order.id);
    }
    const a = await request(srv.baseUrl, 'GET', '/api/me/orders?limit=2', { token: p.buyer.token });
    expect(a.status).toBe(200);
    expect(a.body.items.map((o: any) => o.id)).toEqual(ids.slice(0, 2));
    expect(a.body.next_cursor).toBeTruthy();
    const b = await request(srv.baseUrl, 'GET', `/api/me/orders?limit=2&cursor=${a.body.next_cursor}`, { token: p.buyer.token });
    expect(b.body.items.map((o: any) => o.id)).toEqual(ids.slice(2));
    expect(b.body.next_cursor).toBeNull();
    expect((await request(srv.baseUrl, 'GET', '/api/me/orders?limit=0', { token: p.buyer.token })).status).toBe(400);
    const other = await mkUser(srv.baseUrl);
    expect((await request(srv.baseUrl, 'GET', '/api/me/orders', { token: other.token })).body.items).toEqual([]);
    expect((await request(srv.baseUrl, 'GET', `/api/me/orders?cursor=${a.body.next_cursor}`, { token: other.token })).status).toBe(400);
  });
  it('GET /api/me/tickets: by holder email, all statuses', async () => {
    const p = await mkPending(srv.baseUrl, 2);
    await payOrder(srv.baseUrl, p.buyer.token, p.order.id);
    const r = await request(srv.baseUrl, 'GET', '/api/me/tickets', { token: p.buyer.token });
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(2);
    expect(r.body.items[0].ticket_type_name).toBe(p.types[0].name);
    const other = await mkUser(srv.baseUrl);
    expect((await request(srv.baseUrl, 'GET', '/api/me/tickets', { token: other.token })).body.items).toEqual([]);
  });
  it('GET /api/orgs/:orgId/orders: members only, org scoped', async () => {
    const p = await mkPending(srv.baseUrl, 1);
    const staff = await mkUser(srv.baseUrl);
    await addMember(srv.baseUrl, p.owner.token, p.org.id, staff.email, 'staff');
    for (const t of [p.owner.token, staff.token]) {
      const r = await request(srv.baseUrl, 'GET', `/api/orgs/${p.org.id}/orders`, { token: t });
      expect(r.status).toBe(200);
      expect(r.body.items.map((o: any) => o.id)).toEqual([p.order.id]);
    }
    isErr(await request(srv.baseUrl, 'GET', `/api/orgs/${p.org.id}/orders`, { token: p.buyer.token }), 404, 'not_found');
    isErr(await request(srv.baseUrl, 'GET', `/api/orgs/org_nope/orders`, { token: p.owner.token }), 404, 'not_found');
    expect((await request(srv.baseUrl, 'GET', `/api/orgs/${p.org.id}/orders?limit=x`, { token: p.owner.token })).status).toBe(400);
  });
});
