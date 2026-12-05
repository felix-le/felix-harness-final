import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkSale, placeOrder, remainingOf } from './helpers/orders-create.js';
import { startSweeper } from '../api/src/jobs/sweeper.js';
import { mkPending, payOrder } from './helpers/pay-cancel-expiry.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});

describe('expiry (R76, R77)', () => {
  it('expired hold frees units for the next buyer under lock', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 2 }]);
    const id = s.types[0].id;
    const a = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: id, quantity: 2 }]);
    expect(a.status).toBe(201);
    const next = await mkUser(srv.baseUrl);
    const blocked = await placeOrder(srv.baseUrl, next.token, s.event.id, [{ ticket_type_id: id, quantity: 1 }]);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('sold_out');
    await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [a.body.order.id]);
    expect(await remainingOf(srv.baseUrl, s.event.id, id)).toBe(2);
    const ok = await placeOrder(srv.baseUrl, next.token, s.event.id, [{ ticket_type_id: id, quantity: 2 }]);
    expect(ok.status).toBe(201);
    const st = await pool.query(`SELECT status FROM orders WHERE id = $1`, [a.body.order.id]);
    expect(st.rows[0].status).toBe('expired');
    expect(await remainingOf(srv.baseUrl, s.event.id, id)).toBe(0);
  });
  it('parallel buyers after expiry: exactly capacity succeed', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 5 }]);
    const id = s.types[0].id;
    const a = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: id, quantity: 5 }]);
    await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [a.body.order.id]);
    const us = await Promise.all(Array.from({ length: 20 }, () => mkUser(srv.baseUrl)));
    const rs = await Promise.all(us.map((u) => placeOrder(srv.baseUrl, u.token, s.event.id, [{ ticket_type_id: id, quantity: 1 }])));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(5);
  });
});

describe('sweeper (R90)', () => {
  it('sweeper materialises expiry', async () => {
    const a = await mkPending(srv.baseUrl, 2);
    const b = await mkPending(srv.baseUrl, 2);
    await payOrder(srv.baseUrl, b.buyer.token, b.order.id);
    await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [a.order.id]);
    expect((await pool.query(`SELECT status FROM orders WHERE id = $1`, [a.order.id])).rows[0].status).toBe('pending');
    const h = startSweeper(50);
    try {
      let st = 'pending';
      for (let i = 0; i < 60 && st !== 'expired'; i++) {
        await new Promise((r) => setTimeout(r, 50));
        st = (await pool.query(`SELECT status FROM orders WHERE id = $1`, [a.order.id])).rows[0].status;
      }
      expect(st).toBe('expired');
    } finally {
      h.stop();
    }
    expect((await pool.query(`SELECT status FROM orders WHERE id = $1`, [b.order.id])).rows[0].status).toBe('paid');
    expect(await remainingOf(srv.baseUrl, a.event.id, a.ttId)).toBe(20);
  });
});
