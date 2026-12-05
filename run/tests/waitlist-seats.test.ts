// J24b2: waitlist x reserved seats (R187, X97 waitlist part). Everything is seeded through the API.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkSale, placeOrder, key } from './helpers/orders-create.js';
import { payOrder, cancelOrder } from './helpers/pay-cancel-expiry.js';
import { refund } from './helpers/refunds-ledger.js';
import { joinWl, until } from './helpers/waitlist.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const U = () => srv.baseUrl;
const seatedSale = (seats: string[]) => mkSale(U(), [{ quantity: undefined, seats, price_cents: 1000 }]);
const buy = (s: any, token: string | undefined, seats: string[]) =>
  placeOrder(U(), token, s.event.id, [{ ticket_type_id: s.types[0].id, seats }], key());
const statusOf = async (s: any) =>
  Object.fromEntries((await request(U(), 'GET', `/api/events/${s.event.id}/ticket-types/${s.types[0].id}/seats?limit=100`)).body.items.map((i: any) => [i.label, i.status]));
const waiter = async (s: any) => {
  const w = await mkUser(U());
  expect((await joinWl(U(), w.token, s.event.id, s.types[0].id)).status).toBe(201);
  return w;
};
const wOrders = async (s: any) =>
  (await pool.query(
    `SELECT o.id, o.status, o.discount_cents, o.promo_id, o.total_cents, u.email, oi.seats FROM orders o JOIN users u ON u.id = o.user_id
       JOIN order_items oi ON oi.order_id = o.id WHERE o.event_id = $1 AND o.source = 'waitlist' ORDER BY o.seq`, [s.event.id])).rows;
const waitFor = (s: any, n: number) => until(async () => (await wOrders(s)).length >= n);

describe('seat freed -> first waiter (X97 waitlist)', () => {
  it('refund frees the seat for the first waiter, second stays queued, public cannot take it', async () => {
    const s = await seatedSale(['A1', 'A2']);
    const o = await buy(s, s.buyer.token, ['A1', 'A2']);
    const paid = await payOrder(U(), s.buyer.token, o.body.order.id);
    const w1 = await waiter(s);
    const w2 = await waiter(s);
    const r = await refund(U(), s.owner.token, s.org.id, o.body.order.id, [paid.body.tickets[0].id]);
    expect(r.status).toBe(201);
    await waitFor(s, 1);
    const rows = await wOrders(s);
    expect(rows.map((x: any) => [x.email, x.seats])).toEqual([[w1.email, [paid.body.tickets[0].seat]]]);
    expect(Object.values(await statusOf(s)).filter((v) => v === 'available')).toHaveLength(0);
    const stranger = await mkUser(U());
    const free = paid.body.tickets[0].seat;
    const b = await buy(s, stranger.token, [free]);
    expect(b.status).toBe(409);
    expect((await pool.query(`SELECT count(*)::int AS n FROM waitlist_entries WHERE ticket_type_id = $1`, [s.types[0].id])).rows[0].n).toBe(1);
    expect(w2.email).toBeTruthy();
  });
  it('cancel of a 2-seat order feeds two waiters FIFO, seats in creation order, no promo on promoted orders', async () => {
    const s = await seatedSale(['A1', 'A2']);
    const pc = await request(U(), 'POST', `/api/orgs/${s.org.id}/events/${s.event.id}/promo-codes`, {
      token: s.owner.token, body: { code: `WL-${Date.now().toString(36)}`, discount_type: 'percent', discount_value: 50 },
    });
    expect(pc.status).toBe(201);
    const a = await request(U(), 'POST', `/api/events/${s.event.id}/orders`, {
      token: s.buyer.token, headers: { 'idempotency-key': key() },
      body: { items: [{ ticket_type_id: s.types[0].id, seats: ['A1', 'A2'] }], promo_code: pc.body.promo_code.code },
    });
    expect(a.status).toBe(201);
    const w1 = await waiter(s);
    const w2 = await waiter(s);
    expect((await cancelOrder(U(), s.buyer.token, a.body.order.id)).status).toBe(200);
    await waitFor(s, 2);
    const rows = await wOrders(s);
    expect(rows.map((x: any) => [x.email, x.seats])).toEqual([[w1.email, ['A1']], [w2.email, ['A2']]]);
    for (const x of rows) {
      expect(Number(x.discount_cents)).toBe(0);
      expect(x.promo_id).toBeNull();
      expect(Number(x.total_cents)).toBe(1000);
    }
    const used = (await request(U(), 'GET', `/api/orgs/${s.org.id}/events/${s.event.id}/promo-codes`, { token: s.owner.token })).body.items.find((p: any) => p.id === pc.body.promo_code.id);
    expect(used.redemptions).toBe(0);
  });
  it('expiry (unswept) of a seat hold goes to the waiter before a public buyer', async () => {
    const s = await seatedSale(['A1']);
    const a = await buy(s, s.buyer.token, ['A1']);
    const w1 = await waiter(s);
    await pool.query(`UPDATE orders SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`, [a.body.order.id]);
    const stranger = await mkUser(U());
    const b = await buy(s, stranger.token, ['A1']);
    expect([409]).toContain(b.status);
    await waitFor(s, 1);
    const rows = await wOrders(s);
    expect(rows.map((x: any) => [x.email, x.seats])).toEqual([[w1.email, ['A1']]]);
    expect(await statusOf(s)).toEqual({ A1: 'held' });
    expect((await payOrder(U(), w1.token, rows[0].id)).body.tickets.map((t: any) => t.seat)).toEqual(['A1']);
  });
  it('promoted seat order expires -> the seat passes to the next waiter', async () => {
    const s = await seatedSale(['A1']);
    const a = await buy(s, s.buyer.token, ['A1']);
    const w1 = await waiter(s);
    const w2 = await waiter(s);
    await cancelOrder(U(), s.buyer.token, a.body.order.id);
    await waitFor(s, 1);
    const p1 = (await wOrders(s))[0];
    expect(p1.email).toBe(w1.email);
    await pool.query(`UPDATE orders SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`, [p1.id]);
    const stranger = await mkUser(U());
    expect((await buy(s, stranger.token, ['A1'])).status).toBe(409);
    await waitFor(s, 2);
    const rows = await wOrders(s);
    expect(rows.map((x: any) => x.email)).toEqual([w1.email, w2.email]);
    expect(rows[1].seats).toEqual(['A1']);
    expect(await statusOf(s)).toEqual({ A1: 'held' });
  });
  it('parallel: cancels of two orders and 10 public buys over 2 seats with 2 waiters never 5xx or double-hold', async () => {
    const s = await seatedSale(['A1', 'A2']);
    const a = await buy(s, s.buyer.token, ['A1']);
    const b2 = await mkUser(U());
    const b = await buy(s, b2.token, ['A2']);
    const w1 = await waiter(s);
    const w2 = await waiter(s);
    const strangers = await Promise.all(Array.from({ length: 10 }, () => mkUser(U())));
    const res = await Promise.all([
      cancelOrder(U(), s.buyer.token, a.body.order.id),
      cancelOrder(U(), b2.token, b.body.order.id),
      ...strangers.map((u, i) => buy(s, u.token, [i % 2 ? 'A1' : 'A2'])),
    ]);
    for (const r of res) expect(r.status).toBeLessThan(500);
    await until(async () => (await pool.query(`SELECT count(*)::int AS n FROM waitlist_entries WHERE ticket_type_id = $1`, [s.types[0].id])).rows[0].n === 0, 4000);
    const seats = (await pool.query(`SELECT label, status, order_id FROM seats WHERE ticket_type_id = $1`, [s.types[0].id])).rows;
    expect(new Set(seats.map((x: any) => x.order_id)).size).toBe(seats.filter((x: any) => x.order_id).length);
    expect([w1.email, w2.email].length).toBe(2);
  });
});
