// J24b1: R188 seat in check-in, attendee list and CSV export (X97 output part).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkSale, placeOrder, key } from './helpers/orders-create.js';
import { payOrder } from './helpers/pay-cancel-expiry.js';
import { parseCsv } from './helpers/checkin-attendees-export.js';

let srv: TestServer;
beforeAll(async () => { await setupDb(); srv = await startServer(); });
afterAll(async () => { await srv.close(); await closeDb(); });

describe('seat in attendees, check-in and export', () => {
  it('shows the seat (null when unseated), export has seat right after ticket_type', async () => {
    const s = await mkSale(srv.baseUrl, [
      { quantity: undefined, seats: ['A1', 'A2'], price_cents: 1000 },
      { quantity: 5, price_cents: 0 },
    ]);
    const o1 = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, seats: ['A2'] }], key());
    expect((await payOrder(srv.baseUrl, s.buyer.token, o1.body.order.id)).status).toBe(200);
    const o2 = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[1].id, quantity: 1 }], key());
    expect(o2.status).toBe(201);
    const base = `/api/orgs/${s.org.id}/events/${s.event.id}`;
    const list = await request(srv.baseUrl, 'GET', `${base}/attendees`, { token: s.owner.token });
    const items = list.body.items as any[];
    expect(items.map((i) => i.seat).sort()).toEqual(['A2', null]);
    const csv = parseCsv((await request(srv.baseUrl, 'GET', `${base}/attendees.csv`, { token: s.owner.token })).text);
    expect(csv[0]).toEqual(['ticket_id', 'email', 'name', 'ticket_type', 'seat', 'status', 'checked_in_at']);
    const seated = csv.slice(1).find((r) => r[4] === 'A2')!;
    expect(seated[5]).toBe('valid');
    expect(csv.slice(1).find((r) => r[0] !== seated[0])![4]).toBe('');
    const code = (await pool.query(`SELECT code FROM tickets WHERE seat = 'A2' AND event_id = $1`, [s.event.id])).rows[0].code;
    const ci = await request(srv.baseUrl, 'POST', `${base}/check-in`, { token: s.owner.token, body: { code } });
    expect(ci.status).toBe(200);
    expect(ci.body.ticket.seat).toBe('A2');
  });

  it('export and attendees show the current holder', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: undefined, seats: ['B1'], price_cents: 1000 }]);
    const o = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, seats: ['B1'] }], key());
    await payOrder(srv.baseUrl, s.buyer.token, o.body.order.id);
    await pool.query(`UPDATE tickets SET holder_email = 'new@example.com', holder_email_lc = 'new@example.com', holder_name = 'New Holder' WHERE event_id = $1`, [s.event.id]);
    const base = `/api/orgs/${s.org.id}/events/${s.event.id}`;
    const csv = parseCsv((await request(srv.baseUrl, 'GET', `${base}/attendees.csv`, { token: s.owner.token })).text);
    expect(csv[1].slice(1, 5)).toEqual(['new@example.com', 'New Holder', csv[1][3], 'B1']);
  });
});
