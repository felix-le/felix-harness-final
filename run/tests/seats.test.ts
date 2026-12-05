// J24a: reserved seats (R184-R187, I35, X95-X97 without output columns). Everything is seeded through the API.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkSale, placeOrder, key } from './helpers/orders-create.js';
import { payOrder, cancelOrder } from './helpers/pay-cancel-expiry.js';
import { refund } from './helpers/refunds-ledger.js';
import { cancelEvent } from './helpers/event-cancel.js';
import { joinWl, until } from './helpers/waitlist.js';
import { mkTicketType } from './helpers/events.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});

const labels = (n: number, p = 'S') => Array.from({ length: n }, (_, i) => `${p}${i + 1}`);
/** Sale with one seated type (priced, so orders stay pending until paid). */
const seatedSale = (seats: string[], over: Record<string, unknown> = {}) =>
  mkSale(srv.baseUrl, [{ quantity: undefined, seats, price_cents: 1000, ...over }]);
const buy = (s: any, token: string | undefined, seats: string[], idem: string | null = key()) =>
  placeOrder(srv.baseUrl, token, s.event.id, [{ ticket_type_id: s.types[0].id, seats }], idem);
const mapOf = async (s: any, qs = '') => (await request(srv.baseUrl, 'GET', `/api/events/${s.event.id}/ticket-types/${s.types[0].id}/seats${qs}`)).body;
const statusOf = async (s: any) => Object.fromEntries((await mapOf(s, '?limit=100')).items.map((i: any) => [i.label, i.status]));
const remaining = async (s: any) =>
  (await request(srv.baseUrl, 'GET', `/api/events/${s.event.id}`)).body.ticket_types[0].remaining as number;
const seatRows = async (ttId: string) =>
  (await pool.query(`SELECT label, status, order_id, ticket_id FROM seats WHERE ticket_type_id = $1 ORDER BY seq`, [ttId])).rows;

describe('seated ticket types: create and PATCH (X96)', () => {
  it('creates with seats, quantity = seat count, seated true, remaining = seats', async () => {
    const s = await seatedSale(['A1', 'a2', 'BAL-3']);
    const tt = s.types[0];
    expect(tt.seated).toBe(true);
    expect(tt.quantity).toBe(3);
    expect(tt.remaining).toBe(3);
    expect((await request(srv.baseUrl, 'GET', `/api/events/${s.event.id}`)).body.ticket_types[0].seated).toBe(true);
    expect((await mapOf(s)).items).toEqual([
      { label: 'A1', status: 'available' }, { label: 'a2', status: 'available' }, { label: 'BAL-3', status: 'available' },
    ]);
  });
  it('unseated types report seated false', async () => {
    const s = await mkSale(srv.baseUrl, [{}]);
    expect(s.types[0].seated).toBe(false);
  });
  it.each([
    ['both seats and quantity', { quantity: 3, seats: ['A'] }],
    ['neither', { quantity: undefined }],
    ['empty list', { quantity: undefined, seats: [] }],
    ['5001 labels', { quantity: undefined, seats: labels(5001) }],
    ['duplicate label', { quantity: undefined, seats: ['A1', 'B1', 'A1'] }],
    ['duplicate ignoring case', { quantity: undefined, seats: ['A1', 'a1'] }],
    ['11-char label', { quantity: undefined, seats: ['ABCDEFGHIJK'] }],
    ['empty label', { quantity: undefined, seats: [''] }],
    ['bad characters', { quantity: undefined, seats: ['A 1'] }],
    ['underscore', { quantity: undefined, seats: ['A_1'] }],
    ['non-string label', { quantity: undefined, seats: [5] }],
  ])('create 400 validation_error: %s', async (_n, over) => {
    const s = await mkSale(srv.baseUrl, []);
    const r = await mkTicketType(srv.baseUrl, s.owner.token, s.org.id, s.event.id, over);
    expect(r.res.status).toBe(400);
    expect(r.res.body.error.code).toBe('validation_error');
  });
  it('10-char label and 1-seat type are accepted', async () => {
    const s = await seatedSale(['ABCDEFGH-1']);
    expect(s.types[0].quantity).toBe(1);
  });
  it('5,000 labels in one create, seat map pages are capped and in creation order (M3)', async () => {
    const s = await seatedSale(labels(5000));
    expect(s.types[0].quantity).toBe(5000);
    const first = await mapOf(s, '?limit=1000');
    expect(first.items).toHaveLength(100);
    expect(first.items[0].label).toBe('S1');
    expect(first.next_cursor).toBeTruthy();
    const seen: string[] = first.items.map((i: any) => i.label);
    let cur = first.next_cursor;
    while (cur) {
      const p = await mapOf(s, `?cursor=${encodeURIComponent(cur)}`);
      seen.push(...p.items.map((i: any) => i.label));
      cur = p.next_cursor;
    }
    expect(seen).toEqual(labels(5000));
  });
  it('PATCH seats or quantity on a seated type is 400, other fields still work', async () => {
    const s = await seatedSale(['A1', 'A2']);
    const url = `/api/orgs/${s.org.id}/events/${s.event.id}/ticket-types/${s.types[0].id}`;
    for (const body of [{ seats: ['Z1'] }, { quantity: 5 }, { quantity: 2 }]) {
      const r = await request(srv.baseUrl, 'PATCH', url, { token: s.owner.token, body });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('validation_error');
    }
    const ok = await request(srv.baseUrl, 'PATCH', url, { token: s.owner.token, body: { name: 'VIP' } });
    expect(ok.status).toBe(200);
    expect(ok.body.ticket_type.name).toBe('VIP');
    expect(ok.body.ticket_type.quantity).toBe(2);
  });
  it('PATCH seats on an unseated type is 400', async () => {
    const s = await mkSale(srv.baseUrl, [{}]);
    const r = await request(srv.baseUrl, 'PATCH', `/api/orgs/${s.org.id}/events/${s.event.id}/ticket-types/${s.types[0].id}`, { token: s.owner.token, body: { seats: ['A'] } });
    expect(r.status).toBe(400);
  });
});

describe('seat map', () => {
  it('404 for draft, unknown, unseated type and foreign ids; public without a token', async () => {
    const s = await seatedSale(['A1']);
    const draft = await request(srv.baseUrl, 'POST', `/api/orgs/${s.org.id}/events`, { token: s.owner.token, body: { title: 'D', timezone: 'UTC', starts_at_local: '2027-06-10T10:00', ends_at_local: '2027-06-10T12:00' } });
    const d = await mkTicketType(srv.baseUrl, s.owner.token, s.org.id, draft.body.event.id, { quantity: undefined, seats: ['A1'] });
    const r = await request(srv.baseUrl, 'GET', `/api/events/${draft.body.event.id}/ticket-types/${d.tt.id}/seats`);
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('not_found');
    expect((await request(srv.baseUrl, 'GET', `/api/events/${s.event.id}/ticket-types/tt_nope/seats`)).status).toBe(404);
    const plain = await mkSale(srv.baseUrl, [{}]);
    expect((await request(srv.baseUrl, 'GET', `/api/events/${plain.event.id}/ticket-types/${plain.types[0].id}/seats`)).status).toBe(404);
    expect((await request(srv.baseUrl, 'GET', `/api/events/${plain.event.id}/ticket-types/${s.types[0].id}/seats`)).status).toBe(404);
    expect((await request(srv.baseUrl, 'GET', `/api/events/${s.event.id}/ticket-types/${s.types[0].id}/seats?limit=0`)).status).toBe(400);
  });
});

describe('buying seats: validation (X96)', () => {
  it('quantity on seated, seats on unseated, both, neither, unknown, duplicate: 400 and nothing held', async () => {
    const s = await seatedSale(['A1', 'A2', 'A3']);
    const plain = await mkSale(srv.baseUrl, [{ quantity: 5 }]);
    const tt = s.types[0].id;
    const bad: unknown[][] = [
      [{ ticket_type_id: tt, quantity: 1 }],
      [{ ticket_type_id: tt, quantity: 1, seats: ['A1'] }],
      [{ ticket_type_id: tt }],
      [{ ticket_type_id: tt, seats: [] }],
      [{ ticket_type_id: tt, seats: ['ZZ'] }],
      [{ ticket_type_id: tt, seats: ['A1', 'A1'] }],
      [{ ticket_type_id: tt, seats: ['A1', 'a1'] }],
      [{ ticket_type_id: tt, seats: ['A1'] }, { ticket_type_id: tt, seats: ['a1'] }],
      [{ ticket_type_id: tt, seats: ['A1'] }, { ticket_type_id: tt, quantity: 1 }],
      [{ ticket_type_id: tt, seats: [7] }],
    ];
    for (const items of bad) {
      const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, items);
      expect(r.status, JSON.stringify(items)).toBe(400);
      expect(r.body.error.code).toBe('validation_error');
    }
    const r = await placeOrder(srv.baseUrl, plain.buyer.token, plain.event.id, [{ ticket_type_id: plain.types[0].id, seats: ['A1'] }]);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('validation_error');
    expect(Object.values(await statusOf(s)).every((v) => v === 'available')).toBe(true);
  });
  it('max_per_order counts seats; the same lines merge across entries', async () => {
    const s = await seatedSale(['A1', 'A2', 'A3'], { max_per_order: 2 });
    const r = await buy(s, s.buyer.token, ['A1', 'A2', 'A3']);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('max_per_order_exceeded');
    const ok = await buy(s, s.buyer.token, ['A1', 'A2']);
    expect(ok.status).toBe(201);
  });
  it('401 without a token, 404 on an unknown event', async () => {
    const s = await seatedSale(['A1']);
    expect((await buy(s, undefined, ['A1'])).status).toBe(401);
    expect((await placeOrder(srv.baseUrl, s.buyer.token, 'evt_aaaaaaaaaaaaaaaaaaaaaa', [{ ticket_type_id: s.types[0].id, seats: ['A1'] }])).status).toBe(404);
  });
});

describe('hold, pay, tickets carry the seat', () => {
  it('order holds seats (as created, case-insensitive match), map shows held then sold, tickets carry the seat', async () => {
    const s = await seatedSale(['A1', 'B2', 'C3']);
    const r = await buy(s, s.buyer.token, ['b2', 'A1']);
    expect(r.status).toBe(201);
    expect(r.body.order.items[0].quantity).toBe(2);
    expect(r.body.order.items[0].seats).toEqual(['B2', 'A1']);
    expect(await statusOf(s)).toEqual({ A1: 'held', B2: 'held', C3: 'available' });
    expect(await remaining(s)).toBe(1);
    const paid = await payOrder(srv.baseUrl, s.buyer.token, r.body.order.id);
    expect(paid.status).toBe(200);
    expect(paid.body.tickets.map((t: any) => t.seat).sort()).toEqual(['A1', 'B2']);
    expect(await statusOf(s)).toEqual({ A1: 'sold', B2: 'sold', C3: 'available' });
    const mine = await request(srv.baseUrl, 'GET', `/api/orders/${r.body.order.id}`, { token: s.buyer.token });
    expect(mine.body.tickets.map((t: any) => t.seat).sort()).toEqual(['A1', 'B2']);
    const rows = await seatRows(s.types[0].id);
    expect(rows.filter((x: any) => x.status === 'sold').every((x: any) => x.ticket_id && x.order_id)).toBe(true);
  });
  it('free seated order is paid at once, tickets carry seats, seats sold', async () => {
    const s = await seatedSale(['F1', 'F2'], { price_cents: 0 });
    const r = await buy(s, s.buyer.token, ['F2']);
    expect(r.status).toBe(201);
    expect(r.body.tickets.map((t: any) => t.seat)).toEqual(['F2']);
    expect(await statusOf(s)).toEqual({ F1: 'available', F2: 'sold' });
  });
  it('unseated tickets carry seat null', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 0 }]);
    const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 1 }]);
    expect(r.body.tickets[0].seat).toBeNull();
  });
  it('a seated and an unseated line in one order', async () => {
    const s = await mkSale(srv.baseUrl, [{ quantity: undefined, seats: ['A1', 'A2'], price_cents: 0 }, { price_cents: 0, quantity: 5 }]);
    const r = await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [
      { ticket_type_id: s.types[1].id, quantity: 2 },
      { ticket_type_id: s.types[0].id, seats: ['A2'] },
    ]);
    expect(r.status).toBe(201);
    expect(r.body.tickets.map((t: any) => t.seat).filter(Boolean)).toEqual(['A2']);
    expect(r.body.tickets).toHaveLength(3);
  });
});

describe('409 seat_unavailable holds nothing (I35)', () => {
  it('taken seat in a multi-seat order: nothing of that order is held', async () => {
    const s = await seatedSale(['A1', 'A2', 'A3']);
    expect((await buy(s, s.buyer.token, ['A2'])).status).toBe(201);
    const other = await mkUser(srv.baseUrl);
    const r = await buy(s, other.token, ['A1', 'a2', 'A3']);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('seat_unavailable');
    expect(await statusOf(s)).toEqual({ A1: 'available', A2: 'held', A3: 'available' });
    expect(await remaining(s)).toBe(2);
    expect((await pool.query(`SELECT count(*)::int AS n FROM orders WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [other.email])).rows[0].n).toBe(0);
    // A1 and A3 are still free for the next buyer
    expect((await buy(s, other.token, ['A1', 'A3'])).status).toBe(201);
  });
  it('sold seat, fully sold type: still seat_unavailable', async () => {
    const s = await seatedSale(['A1'], { price_cents: 0 });
    expect((await buy(s, s.buyer.token, ['A1'])).status).toBe(201);
    const other = await mkUser(srv.baseUrl);
    const r = await buy(s, other.token, ['A1']);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('seat_unavailable');
  });
});

describe('idempotency (C2): seat order and case do not matter, replay wins', () => {
  it('same key, seats in another order and case: same stored 201, no second hold', async () => {
    const s = await seatedSale(['A1', 'A2', 'A3']);
    const k = key();
    const a = await buy(s, s.buyer.token, ['A1', 'A2'], k);
    const b = await buy(s, s.buyer.token, ['a2', 'a1'], k);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect((await pool.query(`SELECT count(*)::int AS n FROM orders WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [s.buyer.user.email])).rows[0].n).toBe(1);
  });
  it('same key, different seats: 409 idempotency_conflict', async () => {
    const s = await seatedSale(['A1', 'A2', 'A3']);
    const k = key();
    await buy(s, s.buyer.token, ['A1'], k);
    const r = await buy(s, s.buyer.token, ['A2'], k);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('idempotency_conflict');
  });
  it('replay after the seat was paid, cancelled and taken by someone else still returns the stored 201', async () => {
    const s = await seatedSale(['A1']);
    const k = key();
    const a = await buy(s, s.buyer.token, ['A1'], k);
    expect(a.status).toBe(201);
    expect((await cancelOrder(srv.baseUrl, s.buyer.token, a.body.order.id)).status).toBe(200);
    const other = await mkUser(srv.baseUrl);
    expect((await buy(s, other.token, ['A1'])).status).toBe(201);
    const b = await buy(s, s.buyer.token, ['A1'], k);
    expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect(await statusOf(s)).toEqual({ A1: 'held' });
  });
});

describe('X95: overlapping parallel seat orders', () => {
  it('30 orders over 12 seats: each seat in at most one order, only 201 or 409, never 5xx', async () => {
    const seats = labels(12);
    const s = await seatedSale(seats, { max_per_order: 5 });
    const buyers = await Promise.all(Array.from({ length: 30 }, () => mkUser(srv.baseUrl)));
    const asks = buyers.map((_, i) => [seats[i % 12], seats[(i + 1) % 12], seats[(i + 5) % 12]].slice(0, 1 + (i % 3)));
    const res = await Promise.all(buyers.map((b, i) => buy(s, b.token, asks[i])));
    for (const r of res) expect([201, 409], r.text).toContain(r.status);
    for (const r of res.filter((x) => x.status === 409)) expect(r.body.error.code).toBe('seat_unavailable');
    const won = res.filter((r) => r.status === 201);
    expect(won.length).toBeGreaterThan(0);
    const held = won.flatMap((r) => r.body.order.items[0].seats as string[]);
    expect(new Set(held).size).toBe(held.length);
    const rows = await seatRows(s.types[0].id);
    expect(rows.filter((x: any) => x.status === 'held').map((x: any) => x.label).sort()).toEqual([...held].sort());
    // I35: count(held or sold) = sold_qty + held units
    expect(rows.filter((x: any) => x.status !== 'available').length).toBe(held.length);
    expect(await remaining(s)).toBe(12 - held.length);
  });
  it('the same seat from 20 buyers at once: exactly one wins', async () => {
    const s = await seatedSale(['HOT', 'COLD']);
    const buyers = await Promise.all(Array.from({ length: 20 }, () => mkUser(srv.baseUrl)));
    const res = await Promise.all(buyers.map((b) => buy(s, b.token, ['hot'])));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.status === 409)).toHaveLength(19);
  });
  it('crossed seat order in parallel (A,B vs B,A) never deadlocks', async () => {
    const s = await seatedSale(['A', 'B']);
    const [u1, u2] = await Promise.all([mkUser(srv.baseUrl), mkUser(srv.baseUrl)]);
    const res = await Promise.all([buy(s, u1.token, ['A', 'B']), buy(s, u2.token, ['B', 'A'])]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe('X97: release on expiry, cancel, refund, event cancel (D76)', () => {
  it('cancel frees the seats at once', async () => {
    const s = await seatedSale(['A1', 'A2']);
    const r = await buy(s, s.buyer.token, ['A1', 'A2']);
    expect(await statusOf(s)).toEqual({ A1: 'held', A2: 'held' });
    expect((await cancelOrder(srv.baseUrl, s.buyer.token, r.body.order.id)).status).toBe(200);
    expect(await statusOf(s)).toEqual({ A1: 'available', A2: 'available' });
    expect((await buy(s, (await mkUser(srv.baseUrl)).token, ['A1', 'A2'])).status).toBe(201);
  });
  it('sweeper off: a seat held by an expired-unswept order reads available and can be taken (tiny hold)', async () => {
    const s = await seatedSale(['A1', 'A2']);
    const a = await buy(s, s.buyer.token, ['A1']);
    await pool.query(`UPDATE orders SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`, [a.body.order.id]);
    expect((await pool.query(`SELECT status FROM orders WHERE id = $1`, [a.body.order.id])).rows[0].status).toBe('pending'); // unswept
    expect(await statusOf(s)).toEqual({ A1: 'available', A2: 'available' });
    expect(await remaining(s)).toBe(2);
    const other = await mkUser(srv.baseUrl);
    const b = await buy(s, other.token, ['A1', 'A2']);
    expect(b.status).toBe(201);
    expect(await statusOf(s)).toEqual({ A1: 'held', A2: 'held' });
    // the late payer of the expired order cannot get the seat back
    const late = await payOrder(srv.baseUrl, s.buyer.token, a.body.order.id);
    expect(late.status).toBe(409);
    expect((await pool.query(`SELECT count(*)::int AS n FROM seats WHERE order_id = $1`, [b.body.order.id])).rows[0].n).toBe(2);
  });
  it('expiry materialises: the seat is released and never hands out twice', async () => {
    const s = await seatedSale(['A1']);
    const a = await buy(s, s.buyer.token, ['A1']);
    await pool.query(`UPDATE orders SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`, [a.body.order.id]);
    const other = await mkUser(srv.baseUrl);
    expect((await buy(s, other.token, ['A1'])).status).toBe(201);
    expect((await buy(s, (await mkUser(srv.baseUrl)).token, ['A1'])).status).toBe(409);
    const rows = await seatRows(s.types[0].id);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('held');
  });
  it('refund frees the seat, the void ticket keeps its label; the seat can be bought again', async () => {
    const s = await seatedSale(['A1', 'A2']);
    const r = await buy(s, s.buyer.token, ['A1', 'A2']);
    const paid = await payOrder(srv.baseUrl, s.buyer.token, r.body.order.id);
    const t1 = paid.body.tickets.find((t: any) => t.seat === 'A1');
    const rf = await refund(srv.baseUrl, s.owner.token, s.org.id, r.body.order.id, [t1.id]);
    expect(rf.status).toBe(201);
    expect(await statusOf(s)).toEqual({ A1: 'available', A2: 'sold' });
    expect(await remaining(s)).toBe(1);
    const again = await buy(s, (await mkUser(srv.baseUrl)).token, ['A1']);
    expect(again.status).toBe(201);
    const mine = await request(srv.baseUrl, 'GET', `/api/orders/${r.body.order.id}`, { token: s.buyer.token });
    expect(mine.body.tickets.find((t: any) => t.id === t1.id).seat).toBe('A1');
  });
  it('event cancel frees every seat, pending and sold', async () => {
    const s = await seatedSale(['A1', 'A2', 'A3']);
    const a = await buy(s, s.buyer.token, ['A1']);
    await payOrder(srv.baseUrl, s.buyer.token, a.body.order.id);
    await buy(s, (await mkUser(srv.baseUrl)).token, ['A2']);
    expect((await cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id)).status).toBe(200);
    const rows = await seatRows(s.types[0].id);
    expect(rows.every((x: any) => x.status === 'available' && !x.order_id && !x.ticket_id)).toBe(true);
  });
});

describe('import and waitlist (seated)', () => {
  it('import rows for a seated type are reported in errors, unseated rows import', async () => {
    const s = await mkSale(srv.baseUrl, [{ name: 'Seated', quantity: undefined, seats: ['A1'], price_cents: 0 }, { name: 'GA', price_cents: 0 }]);
    const csv = 'email,name,ticket_type\nx1@example.test,X One,Seated\nx2@example.test,X Two,GA\n';
    const boundary = '----b';
    const body = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`);
    const r = await request(srv.baseUrl, 'POST', `/api/orgs/${s.org.id}/events/${s.event.id}/attendees/import`, {
      token: s.owner.token, body, contentType: `multipart/form-data; boundary=${boundary}`,
    });
    expect(r.status).toBe(200);
    expect(r.body.imported).toBe(1);
    expect(r.body.errors).toHaveLength(1);
    expect(r.body.errors[0].row).toBe(1);
    expect((await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE ticket_type_id = $1`, [s.types[0].id])).rows[0].n).toBe(0);
    expect(await statusOf(s)).toEqual({ A1: 'available' });
  });
  it('a freed seat goes to the first waiter as a pending order for that seat', async () => {
    const s = await seatedSale(['A1', 'A2']);
    const a = await buy(s, s.buyer.token, ['A1', 'A2']);
    const w1 = await mkUser(srv.baseUrl);
    const w2 = await mkUser(srv.baseUrl);
    expect((await joinWl(srv.baseUrl, w1.token, s.event.id, s.types[0].id)).status).toBe(201);
    expect((await joinWl(srv.baseUrl, w2.token, s.event.id, s.types[0].id)).status).toBe(201);
    const wl = (await cancelOrder(srv.baseUrl, s.buyer.token, a.body.order.id));
    expect(wl.status).toBe(200);
    await until(async () => (await pool.query(`SELECT count(*)::int AS n FROM orders WHERE source = 'waitlist' AND event_id = $1`, [s.event.id])).rows[0].n === 2);
    const wo = (await pool.query(`SELECT o.id, u.email, oi.seats FROM orders o JOIN users u ON u.id = o.user_id JOIN order_items oi ON oi.order_id = o.id WHERE o.event_id = $1 AND o.source = 'waitlist' ORDER BY o.seq`, [s.event.id])).rows;
    expect(wo.map((x: any) => [x.email, x.seats])).toEqual([[w1.email, ['A1']], [w2.email, ['A2']]]);
    expect(await statusOf(s)).toEqual({ A1: 'held', A2: 'held' });
    const paid = await payOrder(srv.baseUrl, w1.token, wo[0].id);
    expect(paid.status).toBe(200);
    expect(paid.body.tickets.map((t: any) => t.seat)).toEqual(['A1']);
  });
});

describe('503, never 5xx otherwise (M8)', () => {
  it('a seat row locked elsewhere past lock_timeout answers 503 service_unavailable and holds nothing', async () => {
    const s = await seatedSale(['L1', 'L2']);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT id FROM seats WHERE ticket_type_id = $1 AND label = 'L1' FOR UPDATE`, [s.types[0].id]);
      const r = await buy(s, s.buyer.token, ['L1', 'L2']);
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe('service_unavailable');
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    expect(await statusOf(s)).toEqual({ L1: 'available', L2: 'available' });
    expect((await buy(s, s.buyer.token, ['L1', 'L2'])).status).toBe(201);
  });
});

describe('promo code with seated lines (J23 + J24a merge)', () => {
  it('discounts seated lines, holds the seats, redeems once, and replays idempotently', async () => {
    const s = await seatedSale(['P1', 'P2'], { price_cents: 1000 });
    const pc = await request(srv.baseUrl, 'POST', `/api/orgs/${s.org.id}/events/${s.event.id}/promo-codes`, {
      token: s.owner.token, body: { code: `MIX-${Date.now().toString(36)}`, discount_type: 'percent', discount_value: 50 },
    });
    expect(pc.status).toBe(201);
    const k = key();
    const send = (seats: string[], code: string) =>
      request(srv.baseUrl, 'POST', `/api/events/${s.event.id}/orders`, {
        token: s.buyer.token, headers: { 'idempotency-key': k },
        body: { items: [{ ticket_type_id: s.types[0].id, seats }], promo_code: code },
      });
    const a = await send(['p1', 'P2'], ` ${pc.body.promo_code.code.toLowerCase()} `);
    expect(a.status).toBe(201);
    expect(a.body.order.discount_cents).toBe(1000);
    expect(await statusOf(s)).toEqual({ P1: 'held', P2: 'held' });
    const b = await send(['P2', 'P1'], pc.body.promo_code.code);
    expect(b.status).toBe(201);
    expect(b.body.order.id).toBe(a.body.order.id);
    const used = (await request(srv.baseUrl, 'GET', `/api/orgs/${s.org.id}/events/${s.event.id}/promo-codes`, { token: s.owner.token })).body.items.find((p: any) => p.id === pc.body.promo_code.id);
    expect(used.redemptions).toBe(1);
  });
});
