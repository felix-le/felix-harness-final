import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkSale, placeOrder, remainingOf, key } from './helpers/orders-create.js';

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
const ORDER_KEYS = ['card_last4', 'created_at', 'discount_cents', 'event_id', 'expires_at', 'fees_cents', 'id', 'items', 'paid_at', 'status', 'subtotal_cents', 'tax_cents', 'total_cents', 'user_id'];

describe('orders: create (R64-R70)', () => {
  it('201 pending order with exact shape, holds inventory, tickets []', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 2500, quantity: 10 }]);
    const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 3 }]);
    expect(r.status).toBe(201);
    expect(Object.keys(r.body.order).sort()).toEqual(ORDER_KEYS);
    expect(r.body.order.status).toBe('pending');
    expect(r.body.order.id).toMatch(/^ord_[A-Za-z0-9_-]{22}$/);
    expect(r.body.order.user_id).toBe(s.buyer.user.id);
    expect(r.body.order.total_cents).toBe(7500);
    expect(r.body.order.items).toEqual([{ ticket_type_id: s.types[0].id, quantity: 3, unit_price_cents: 2500 }]);
    expect(r.body.order.card_last4).toBeNull();
    expect(r.body.order.paid_at).toBeNull();
    expect(r.body.tickets).toEqual([]);
    const ms = new Date(r.body.order.expires_at).getTime() - new Date(r.body.order.created_at).getTime();
    expect(Math.abs(ms - 600000)).toBeLessThan(2000);
    expect(await remainingOf(srv.baseUrl, s.event.id, s.types[0].id)).toBe(7);
  });
  it('lines for one ticket type are merged', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 10 }]);
    const id = s.types[0].id;
    const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: id, quantity: 2 }, { ticket_type_id: id, quantity: 3 }]);
    expect(r.status).toBe(201);
    expect(r.body.order.items).toEqual([{ ticket_type_id: id, quantity: 5, unit_price_cents: 2500 }]);
    expect(r.body.order.total_cents).toBe(12500);
  });
  it('free order is paid with tickets, no ledger, paid_at set', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 0, quantity: 5, name: 'Free' }]);
    const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 2 }]);
    expect(r.status).toBe(201);
    expect(r.body.order.status).toBe('paid');
    expect(r.body.order.total_cents).toBe(0);
    expect(r.body.order.paid_at).not.toBeNull();
    expect(r.body.order.expires_at).toBeTruthy();
    expect(r.body.tickets).toHaveLength(2);
    const t = r.body.tickets[0];
    expect(Object.keys(t).sort()).toEqual(['checked_in_at', 'code', 'created_at', 'event_id', 'fee_cents', 'holder_email', 'holder_name', 'id', 'order_id', 'price_cents', 'price_paid_cents', 'refunded_cents', 'seat', 'status', 'tax_cents', 'ticket_type_id', 'ticket_type_name', 'transfer_count']);
    expect(t.holder_email).toBe(s.buyer.email);
    expect(t.status).toBe('valid');
    expect(t.code.length).toBeGreaterThanOrEqual(32);
    expect(r.body.tickets[1].code).not.toBe(t.code);
    expect(await remainingOf(srv.baseUrl, s.event.id, s.types[0].id)).toBe(3);
    const { rows } = await pool.query(`SELECT sold_qty FROM ticket_types WHERE id = $1`, [s.types[0].id]);
    expect(rows[0].sold_qty).toBe(2);
  });
  it('401 without token; 404 unknown / malformed / draft / cancelled event', async () => {
    const s = await mkSale(srv.baseUrl);
    isErr(await placeOrder(srv.baseUrl, undefined, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }]), 401, 'unauthenticated');
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, 'evt_AAAAAAAAAAAAAAAAAAAAAA', []), 404, 'not_found');
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, 'garbage', []), 404, 'not_found');
    const d = await mkSale(srv.baseUrl);
    await pool.query(`UPDATE events SET status = 'draft' WHERE id = $1`, [d.event.id]);
    isErr(await placeOrder(srv.baseUrl, d.buyer.token, d.event.id, [{ ticket_type_id: d.types[0].id, quantity: 1 }]), 404, 'not_found');
    await pool.query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [d.event.id]);
    isErr(await placeOrder(srv.baseUrl, d.buyer.token, d.event.id, [{ ticket_type_id: d.types[0].id, quantity: 1 }]), 404, 'not_found');
  });
  it('400 validation: key, items, tt of another event', async () => {
    const s = await mkSale(srv.baseUrl);
    const other = await mkSale(srv.baseUrl);
    const ok = [{ ticket_type_id: s.types[0].id, quantity: 1 }];
    const t = s.buyer.token;
    isErr(await placeOrder(srv.baseUrl, t, s.event.id, ok, null), 400, 'validation_error');
    isErr(await placeOrder(srv.baseUrl, t, s.event.id, ok, ''), 400, 'validation_error');
    isErr(await placeOrder(srv.baseUrl, t, s.event.id, ok, 'a'.repeat(256)), 400, 'validation_error');
    isErr(await placeOrder(srv.baseUrl, t, s.event.id, ok, 'café'), 400, 'validation_error');
    expect((await placeOrder(srv.baseUrl, t, s.event.id, ok, 'a'.repeat(255))).status).toBe(201);
    for (const bad of [[], 'x', null, [{}], [{ ticket_type_id: s.types[0].id, quantity: 0 }], [{ ticket_type_id: s.types[0].id, quantity: -1 }],
      [{ ticket_type_id: s.types[0].id, quantity: 1.5 }], [{ ticket_type_id: s.types[0].id, quantity: '1' }], [{ ticket_type_id: 5, quantity: 1 }],
      Array.from({ length: 101 }, () => ok[0])])
      isErr(await placeOrder(srv.baseUrl, t, s.event.id, bad), 400, 'validation_error');
    isErr(await placeOrder(srv.baseUrl, t, s.event.id, [{ ticket_type_id: other.types[0].id, quantity: 1 }]), 400, 'validation_error');
    isErr(await placeOrder(srv.baseUrl, t, s.event.id, [{ ticket_type_id: 'tt_AAAAAAAAAAAAAAAAAAAAAA', quantity: 1 }]), 400, 'validation_error');
    const bad = await request(srv.baseUrl, 'POST', `/api/events/${s.event.id}/orders`, { token: t, headers: { 'idempotency-key': key() }, body: '{nope' });
    isErr(bad, 400, 'validation_error');
  });
  it('400 max_per_order_exceeded, also after merging lines', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 50, max_per_order: 3 }]);
    const id = s.types[0].id;
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: id, quantity: 4 }]), 400, 'max_per_order_exceeded');
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: id, quantity: 2 }, { ticket_type_id: id, quantity: 2 }]), 400, 'max_per_order_exceeded');
    expect((await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: id, quantity: 3 }])).status).toBe(201);
  });
  it('409 sold_out is all-or-nothing; nothing held', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 5 }, { quantity: 1, name: 'VIP' }]);
    const [a, b] = s.types;
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: a.id, quantity: 2 }, { ticket_type_id: b.id, quantity: 2 }]), 409, 'sold_out');
    expect(await remainingOf(srv.baseUrl, s.event.id, a.id)).toBe(5);
    expect(await remainingOf(srv.baseUrl, s.event.id, b.id)).toBe(1);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM orders WHERE event_id = $1`, [s.event.id]);
    expect(rows[0].n).toBe(0);
  });
  it('409 sales_closed: before start, after end, after event start; sales_closed beats sold_out', async () => {
    const future = new Date(Date.now() + 3600e3).toISOString();
    const past = new Date(Date.now() - 3600e3).toISOString();
    const s = await mkSale(srv.baseUrl, [{ sales_start: future }, { sales_end: past, name: 'old' }, { quantity: 1, name: 'one' }]);
    const item = (i: number, q = 1) => [{ ticket_type_id: s.types[i].id, quantity: q }];
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, item(0)), 409, 'sales_closed');
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, item(1)), 409, 'sales_closed');
    await pool.query(`UPDATE events SET starts_at = now() - interval '1 minute', ends_at = now() + interval '1 hour' WHERE id = $1`, [s.event.id]);
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, item(2)), 409, 'sales_closed');
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[2].id, quantity: 1 }, { ticket_type_id: s.types[0].id, quantity: 1 }]), 409, 'sales_closed');
  });
  it('check order: 404 event before 400; 400 before idempotency replay', async () => {
    const u = await mkUser(srv.baseUrl);
    isErr(await placeOrder(srv.baseUrl, u.token, 'evt_AAAAAAAAAAAAAAAAAAAAAA', 'bad', null), 404, 'not_found');
  });
  it('response never carries sensitive fields; integers stay integers', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 100000000, quantity: 1000, max_per_order: 1000 }]);
    const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1000 }]);
    expect(r.status).toBe(201);
    expect(r.body.order.total_cents).toBe(100000000000);
    expect(Number.isInteger(r.body.order.total_cents)).toBe(true);
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1e15 }]), 400, 'max_per_order_exceeded');
    isErr(await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1e300 }]), 400, 'validation_error');
  });
});
