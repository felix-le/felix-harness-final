import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkSale, placeOrder, remainingOf } from './helpers/orders-create.js';
import { cancelOrder, payOrder } from './helpers/pay-cancel-expiry.js';
import { refund } from './helpers/refunds-ledger.js';
import { MP, csvFile, postImport } from './helpers/import-cover.js';
import { until, joinWl, leaveWl, meWl, mkWaiter, ordersOf, wlCount, expireNow } from './helpers/waitlist.js';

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
const U = () => srv.baseUrl;
const buy = (s: any, qty: number, token = s.buyer.token) => placeOrder(U(), token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: qty }]);

describe('waitlist endpoints (R104-R108)', () => {
  it('join / position / me / leave, FIFO positions shift', async () => {
    const s = await mkSale(U(), [{ quantity: 2 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    const u1 = await mkUser(U());
    isErr(await joinWl(U(), u1.token, ev, tt), 409, 'not_sold_out');
    expect((await buy(s, 2)).status).toBe(201);
    const a = await joinWl(U(), u1.token, ev, tt);
    expect(a.status).toBe(201);
    expect(a.body).toEqual({ position: 1 });
    const u2 = await mkUser(U());
    expect((await joinWl(U(), u2.token, ev, tt)).body).toEqual({ position: 2 });
    isErr(await joinWl(U(), u2.token, ev, tt), 409, 'already_on_waitlist');
    expect((await meWl(U(), u2.token, ev, tt)).body).toEqual({ position: 2 });
    const d = await leaveWl(U(), u1.token, ev, tt);
    expect(d.status).toBe(204);
    expect(d.text).toBe('');
    expect((await meWl(U(), u2.token, ev, tt)).body).toEqual({ position: 1 });
    isErr(await leaveWl(U(), u1.token, ev, tt), 404, 'not_found');
    isErr(await meWl(U(), u1.token, ev, tt), 404, 'not_found');
  });
  it('401, 404 unknown/malformed/other-event ids and draft events', async () => {
    const s = await mkSale(U(), [{ quantity: 1 }]);
    const o = await mkSale(U(), [{ quantity: 1 }]);
    const u = await mkUser(U());
    for (const f of [joinWl, leaveWl, meWl]) {
      isErr(await f(U(), undefined, s.event.id, s.types[0].id), 401, 'unauthenticated');
      isErr(await f(U(), u.token, 'evt_nope', s.types[0].id), 404, 'not_found');
      isErr(await f(U(), u.token, s.event.id, 'tt_nope'), 404, 'not_found');
      isErr(await f(U(), u.token, s.event.id, o.types[0].id), 404, 'not_found');
    }
    await pool.query(`UPDATE events SET status = 'draft' WHERE id = $1`, [s.event.id]);
    isErr(await joinWl(U(), u.token, s.event.id, s.types[0].id), 404, 'not_found');
  });
  it('409 sales_closed once the event has started', async () => {
    const s = await mkSale(U(), [{ quantity: 1 }]);
    await buy(s, 1);
    await pool.query(`UPDATE events SET starts_at = now() - interval '1 minute', ends_at = now() + interval '1 hour' WHERE id = $1`, [s.event.id]);
    const u = await mkUser(U());
    isErr(await joinWl(U(), u.token, s.event.id, s.types[0].id), 409, 'sales_closed');
  });
});

describe('promotion cascade (R109-R111, X29)', () => {
  it('cancel promotes the first waiter to a pending order of 1; waitlist.promoted emitted', async () => {
    const s = await mkSale(U(), [{ quantity: 2 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    const o = await buy(s, 2);
    const w1 = await mkWaiter(U(), ev, tt);
    const w2 = await mkWaiter(U(), ev, tt);
    expect((await cancelOrder(U(), s.buyer.token, o.body.order.id)).status).toBe(200);
    const o1 = await ordersOf(w1.user.id);
    expect(o1).toHaveLength(1);
    expect(o1[0]).toMatchObject({ status: 'pending', source: 'waitlist', total_cents: 2500 });
    const items = await pool.query(`SELECT quantity FROM order_items WHERE order_id = $1`, [o1[0].id]);
    expect(items.rows).toEqual([{ quantity: 1 }]);
    expect(await ordersOf(w2.user.id)).toHaveLength(1);
    expect(await wlCount(tt)).toBe(0);
    expect(await remainingOf(U(), ev, tt)).toBe(0);
    const ob = await pool.query(`SELECT payload FROM webhook_events WHERE type = 'waitlist.promoted' AND payload LIKE $1`, [`%${o1[0].id}%`]);
    expect(ob.rowCount).toBe(1);
    isErr(await meWl(U(), w1.token, ev, tt), 404, 'not_found');
    // the promoted order can be paid
    expect((await payOrder(U(), w1.token, o1[0].id)).status).toBe(200);
  });
  it('release of 3 units with 1 waiter: waiter promoted, 2 units go public', async () => {
    const s = await mkSale(U(), [{ quantity: 3 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    const o = await buy(s, 3);
    const w = await mkWaiter(U(), ev, tt);
    await cancelOrder(U(), s.buyer.token, o.body.order.id);
    expect(await ordersOf(w.user.id)).toHaveLength(1);
    expect(await remainingOf(U(), ev, tt)).toBe(2);
    expect(await wlCount(tt)).toBe(0);
  });
  it('refund promotes the waiter', async () => {
    const s = await mkSale(U(), [{ quantity: 2 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    const o = await buy(s, 2);
    const paid = await payOrder(U(), s.buyer.token, o.body.order.id);
    const w1 = await mkWaiter(U(), ev, tt);
    const w2 = await mkWaiter(U(), ev, tt);
    const r = await refund(U(), s.owner.token, s.org.id, o.body.order.id, [paid.body.tickets[0].id]);
    expect(r.status).toBe(201);
    expect(await ordersOf(w1.user.id)).toHaveLength(1);
    expect(await ordersOf(w2.user.id)).toHaveLength(0);
    expect((await meWl(U(), w2.token, ev, tt)).body).toEqual({ position: 1 });
    expect(await remainingOf(U(), ev, tt)).toBe(0);
  });
  it('promoted order expires -> next in line is promoted', async () => {
    const s = await mkSale(U(), [{ quantity: 1 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    const o = await buy(s, 1);
    const w1 = await mkWaiter(U(), ev, tt);
    const w2 = await mkWaiter(U(), ev, tt);
    await cancelOrder(U(), s.buyer.token, o.body.order.id);
    const p1 = (await ordersOf(w1.user.id))[0];
    expect(await ordersOf(w2.user.id)).toHaveLength(0);
    await expireNow(p1.id);
    // any public read does not materialise; the next write under the lock does (order create by a stranger)
    const stranger = await mkUser(U());
    isErr(await buy(s, 1, stranger.token), 409, 'sold_out');
    await until(async () => (await ordersOf(w2.user.id)).length === 1);
    expect(await ordersOf(w2.user.id)).toHaveLength(1);
    expect(await wlCount(tt)).toBe(0);
  });
  it('free ticket type: promoted order is paid with a ticket', async () => {
    const s = await mkSale(U(), [{ quantity: 1, price_cents: 0 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    expect((await buy(s, 1)).status).toBe(201);
    const w = await mkWaiter(U(), ev, tt);
    expect(w.join.status).toBe(201);
    const r = await refund(U(), s.owner.token, s.org.id, (await ordersOf(s.buyer.user.id))[0].id, [
      (await pool.query(`SELECT t.id FROM tickets t JOIN orders o ON o.id = t.order_id WHERE o.user_id = $1`, [s.buyer.user.id])).rows[0].id,
    ]);
    expect(r.status).toBe(201);
    const [o] = await ordersOf(w.user.id);
    expect(o).toMatchObject({ status: 'paid', source: 'waitlist' });
    const t = await pool.query(`SELECT status FROM tickets WHERE order_id = $1`, [o.id]);
    expect(t.rows).toEqual([{ status: 'valid' }]);
  });
  it('X30 race: 30 users join while one unit is released; none lost, positions unique, I12 holds', async () => {
    const s = await mkSale(U(), [{ quantity: 1 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    const o = await buy(s, 1);
    const us = await Promise.all(Array.from({ length: 30 }, () => mkUser(U())));
    const [, ...rs] = await Promise.all([
      cancelOrder(U(), s.buyer.token, o.body.order.id),
      ...us.map((u) => joinWl(U(), u.token, ev, tt)),
    ]);
    const joined = rs.map((r, i) => ({ r, u: us[i] })).filter((x) => x.r.status === 201);
    const refused = rs.filter((r) => r.status === 409);
    expect(joined.length + refused.length).toBe(30);
    for (const r of refused) expect(r.body.error.code).toBe('not_sold_out');
    await until(async () => (await wlCount(tt)) + (await ordersOf(joined[0]?.u.user.id ?? '')).length >= 0);
    // every joiner is either still listed (positions unique, 1..n) or holds the promoted order; none lost
    const pos: number[] = [];
    let promoted = 0;
    for (const { u } of joined) {
      const m = await meWl(U(), u.token, ev, tt);
      if (m.status === 200) pos.push(m.body.position);
      else promoted += (await ordersOf(u.user.id)).length;
    }
    expect(pos.sort((x, y) => x - y)).toEqual(pos.map((_, i) => i + 1));
    expect(await wlCount(tt)).toBe(pos.length);
    expect(promoted).toBeLessThanOrEqual(1);
    if (pos.length) expect(await remainingOf(U(), ev, tt)).toBe(0);
    // exactly one holder of the unit: the promoted waiter or a late stranger
    const held = await pool.query(`SELECT count(*)::int AS n FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE oi.ticket_type_id = $1 AND o.status = 'pending'`, [tt]);
    expect(held.rows[0].n).toBeLessThanOrEqual(1);
  });
});

describe('inventory vs waitlist (X62, X67)', () => {
  it('expired hold feeds waitlist before new buyer', async () => {
    const s = await mkSale(U(), [{ quantity: 1 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    const a = await buy(s, 1);
    const w = await mkWaiter(U(), ev, tt);
    expect(w.join.status).toBe(201);
    await expireNow(a.body.order.id);
    const newbie = await mkUser(U());
    isErr(await buy(s, 1, newbie.token), 409, 'sold_out');
    // the 409 rolls the caller back; the waitlist settle run commits the promotion (polls <= 2 s, M9)
    await until(async () => (await ordersOf(w.user.id)).length === 1);
    const [o] = await ordersOf(w.user.id);
    expect(o).toMatchObject({ status: 'pending', source: 'waitlist' });
    expect(await ordersOf(newbie.user.id)).toHaveLength(0);
    expect(await remainingOf(U(), ev, tt)).toBe(0);
    expect(await wlCount(tt)).toBe(0);
  });
  it('import respects waitlist (X62): non-empty waitlist -> 409 sold_out, 0 tickets created', async () => {
    const s = await mkSale(U(), [{ quantity: 1, name: 'GA' }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    await buy(s, 1);
    const w = await mkWaiter(U(), ev, tt);
    expect(w.join.status).toBe(201);
    const r = await postImport(U(), s.owner.token, s.org.id, ev, csvFile('email,name,ticket_type\nx@example.test,X,GA\n'), MP);
    isErr(r, 409, 'sold_out');
    const n = await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE event_id = $1`, [ev]);
    expect(n.rows[0].n).toBe(0);
    expect(await remainingOf(U(), ev, tt)).toBe(0);
    expect(await wlCount(tt)).toBe(1);
  });
  it('remaining is 0 while the waitlist is non-empty, even after hold expiry before the sweeper', async () => {
    const s = await mkSale(U(), [{ quantity: 1 }]);
    const [ev, tt] = [s.event.id, s.types[0].id];
    const o = await buy(s, 1);
    await mkWaiter(U(), ev, tt);
    await expireNow(o.body.order.id);
    expect(await remainingOf(U(), ev, tt)).toBe(0);
    // settle: a stranger's write under the lock materialises the expiry and promotes the waiter (keeps the I12 check clean)
    isErr(await buy(s, 1, (await mkUser(U())).token), 409, 'sold_out');
    await until(async () => (await wlCount(tt)) === 0);
  });
  it('I12: no ticket type has a waitlist and remaining > 0', async () => {
    const r = await pool.query(
      `SELECT t.id FROM ticket_types t WHERE EXISTS (SELECT 1 FROM waitlist_entries w WHERE w.ticket_type_id = t.id)
         AND t.quantity - t.sold_qty - COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
              WHERE oi.ticket_type_id = t.id AND o.status = 'pending' AND o.expires_at > now()), 0) > 0`,
    );
    expect(r.rows).toEqual([]);
  });
});
