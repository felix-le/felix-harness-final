import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkSale, placeOrder, remainingOf } from './helpers/orders-create.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const oversold = async () =>
  (await pool.query(
    `SELECT id FROM ticket_types tt WHERE sold_qty + COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.ticket_type_id = tt.id AND o.status = 'pending' AND o.expires_at > clock_timestamp()), 0) > quantity`)).rowCount;

describe('inventory race (I1, I2)', () => {
  it('200 parallel orders on 50 units: exactly 50 succeed, never oversell', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 50 }]);
    const buyers = await Promise.all(Array.from({ length: 200 }, () => mkUser(srv.baseUrl)));
    const rs = await Promise.all(buyers.map((b) => placeOrder(srv.baseUrl, b.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }])));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(50);
    const rest = rs.filter((r) => r.status !== 201);
    expect(rest).toHaveLength(150);
    expect(rest.every((r) => r.status === 409 && r.body.error.code === 'sold_out')).toBe(true);
    expect(await remainingOf(srv.baseUrl, s.event.id, s.types[0].id)).toBe(0);
    expect(await oversold()).toBe(0);
  });
  it('mixed multi-line orders in opposite line order do not deadlock or oversell', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 30 }, { quantity: 30, name: 'B' }]);
    const [a, b] = s.types;
    const buyers = await Promise.all(Array.from({ length: 40 }, () => mkUser(srv.baseUrl)));
    const rs = await Promise.all(buyers.map((u, i) => placeOrder(srv.baseUrl, u.token, s.event.id,
      i % 2 ? [{ ticket_type_id: a.id, quantity: 2 }, { ticket_type_id: b.id, quantity: 1 }] : [{ ticket_type_id: b.id, quantity: 2 }, { ticket_type_id: a.id, quantity: 1 }])));
    expect(rs.every((r) => r.status === 201 || (r.status === 409 && r.body.error.code === 'sold_out'))).toBe(true);
    expect(await oversold()).toBe(0);
    const rem = (await remainingOf(srv.baseUrl, s.event.id, a.id)) + (await remainingOf(srv.baseUrl, s.event.id, b.id));
    expect(rem).toBe(60 - rs.filter((r) => r.status === 201).length * 3);
  });
  it('free orders race: sold_qty equals ticket count (I2)', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 20, price_cents: 0 }]);
    const buyers = await Promise.all(Array.from({ length: 60 }, () => mkUser(srv.baseUrl)));
    const rs = await Promise.all(buyers.map((u) => placeOrder(srv.baseUrl, u.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }])));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(20);
    const { rows } = await pool.query(`SELECT sold_qty, (SELECT count(*)::int FROM tickets WHERE ticket_type_id = $1 AND status <> 'void') AS n FROM ticket_types WHERE id = $1`, [s.types[0].id]);
    expect(rows[0].sold_qty).toBe(20);
    expect(rows[0].n).toBe(20);
  });
});
