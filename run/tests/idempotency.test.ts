import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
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
const count = async (eventId: string) => (await pool.query(`SELECT count(*)::int AS n FROM orders WHERE event_id = $1`, [eventId])).rows[0].n as number;

describe('idempotency (R71-R75, I6)', () => {
  it('same key + same body replays the original 201 and creates nothing', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 10 }]);
    const k = key();
    const items = [{ ticket_type_id: s.types[0].id, quantity: 2 }];
    const a = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, items, k);
    const b = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, items, k);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect(await count(s.event.id)).toBe(1);
    expect(await remainingOf(srv.baseUrl, s.event.id, s.types[0].id)).toBe(8);
  });
  it('line order and splitting do not change the body identity', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 20 }, { quantity: 20, name: 'B' }]);
    const [a, b] = s.types;
    const k = key();
    const first = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: a.id, quantity: 2 }, { ticket_type_id: b.id, quantity: 1 }, { ticket_type_id: a.id, quantity: 1 }], k);
    const second = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: b.id, quantity: 1 }, { ticket_type_id: a.id, quantity: 3 }], k);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(await count(s.event.id)).toBe(1);
  });
  it('same key + different body -> 409 idempotency_conflict', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 10 }]);
    const k = key();
    await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }], k);
    const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 2 }], k);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('idempotency_conflict');
    expect(await count(s.event.id)).toBe(1);
  });
  it('same key, same body, different event -> conflict; keys are scoped per user', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 10 }]);
    const s2 = await mkSale(srv.baseUrl, [{ quantity: 10 }]);
    const k = key();
    expect((await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }], k)).status).toBe(201);
    const other = await placeOrder(srv.baseUrl, s.buyer.token, s2.event.id, [{ ticket_type_id: s2.types[0].id, quantity: 1 }], k);
    expect(other.body.error.code).toBe('idempotency_conflict');
    const again = await placeOrder(srv.baseUrl, s2.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }], k);
    expect(again.status).toBe(201);
    expect(await count(s.event.id)).toBe(2);
  });
  it('a failed request does not use up its key', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 2 }]);
    const k = key();
    const big = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 3 }], k);
    expect(big.status).toBe(409);
    expect(big.body.error.code).toBe('sold_out');
    const ok = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }], k);
    expect(ok.status).toBe(201);
    const n = (await pool.query(`SELECT count(*)::int AS n FROM idempotency_keys WHERE key = $1`, [k])).rows[0].n;
    expect(n).toBe(1);
  });
  it('replay returns the stored response even after the hold expired', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 5 }]);
    const k = key();
    const items = [{ ticket_type_id: s.types[0].id, quantity: 1 }];
    const a = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, items, k);
    await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [a.body.order.id]);
    const b = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, items, k);
    expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
  });
  it('100 parallel posts with one key produce exactly one order', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: 10 }]);
    const k = key();
    const items = [{ ticket_type_id: s.types[0].id, quantity: 2 }];
    const rs = await Promise.all(Array.from({ length: 100 }, () => placeOrder(srv.baseUrl, s.buyer.token, s.event.id, items, k)));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.order.id)).size).toBe(1);
    expect(await count(s.event.id)).toBe(1);
    expect(await remainingOf(srv.baseUrl, s.event.id, s.types[0].id)).toBe(8);
  });
  it('replay of a free order does not issue tickets twice', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 0, quantity: 5 }]);
    const k = key();
    const items = [{ ticket_type_id: s.types[0].id, quantity: 2 }];
    const a = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, items, k);
    const b = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, items, k);
    expect(b.body).toEqual(a.body);
    const n = (await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE event_id = $1`, [s.event.id])).rows[0].n;
    expect(n).toBe(2);
  });
});
