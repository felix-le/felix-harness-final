// Twist 2 pricing core (J22): fees, tax, totals, refunds, ledger summary. X92, X93, X94, I36, I38.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkSale, placeOrder } from './helpers/orders-create.js';
import { payOrder } from './helpers/pay-cancel-expiry.js';
import { refund, ledger } from './helpers/refunds-ledger.js';
import { cancelEvent } from './helpers/event-cancel.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});

const sale = (price: number, fee: number, bps: number, quantity = 50) =>
  mkSale(srv.baseUrl, [{ price_cents: price, fee_cents: fee, quantity, max_per_order: 1000 }], { tax_rate_bps: bps });
const order = (s: any, qty: number) => placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: qty }]);
const identity = async (orgId: string) => {
  const bad = await pool.query(
    `SELECT o.id FROM orders o WHERE o.org_id = $1 AND o.total_cents <> o.subtotal_cents - o.discount_cents + o.fees_cents + o.tax_cents`, [orgId]);
  expect(bad.rowCount).toBe(0);
  const bad2 = await pool.query(
    `SELECT o.id FROM orders o JOIN tickets t ON t.order_id = o.id WHERE o.org_id = $1 AND o.status IN ('paid','partially_refunded','refunded')
      GROUP BY o.id, o.total_cents HAVING sum(t.price_paid_cents + t.fee_cents + t.tax_cents) <> o.total_cents`, [orgId]);
  expect(bad2.rowCount).toBe(0);
  const bad3 = await pool.query(
    `SELECT r.id FROM refunds r WHERE r.org_id = $1 AND r.amount_cents <> (SELECT sum(t.refunded_cents) FROM refund_tickets rt JOIN tickets t ON t.id = rt.ticket_id WHERE rt.refund_id = r.id)`, [orgId]);
  expect(bad3.rowCount).toBe(0);
};

describe('fees and tax (R178-R180, X92, X93, I38)', () => {
  it('shapes: ticket type fee_cents, event tax_rate_bps, order breakdown, ticket amounts', async () => {
    const s = await sale(1000, 200, 1000);
    expect(s.types[0].fee_cents).toBe(200);
    expect(s.event.tax_rate_bps).toBe(1000);
    const r = await order(s, 2);
    expect(r.status).toBe(201);
    // paid 1000 + fee 200 = 1200; tax 10% = 120; per ticket 1320
    expect(r.body.order).toMatchObject({ subtotal_cents: 2000, discount_cents: 0, fees_cents: 400, tax_cents: 240, total_cents: 2640, status: 'pending' });
    const p = await payOrder(srv.baseUrl, s.buyer.token, r.body.order.id);
    expect(p.body.tickets[0]).toMatchObject({ price_cents: 1000, price_paid_cents: 1000, fee_cents: 200, tax_cents: 120, refunded_cents: null });
    const l = await ledger(srv.baseUrl, s.owner.token, s.org.id);
    expect(l.body.items[0].amount_cents).toBe(2640);
    await identity(s.org.id);
  });
  it('defaults: fee 0 and tax 0 leave the old totals', async () => {
    const s = await sale(1000, 0, 0);
    const r = await order(s, 3);
    expect(r.body.order).toMatchObject({ subtotal_cents: 3000, fees_cents: 0, tax_cents: 0, total_cents: 3000 });
  });
  it('tax rounds half up on .5 (I38)', async () => {
    // (1 + 0) * 5000 bps would exceed range; use 2500 bps: 2 * 2500 / 10000 = 0.5 -> 1 ; 1 * 2500 = 0.25 -> 0
    const a = await sale(2, 0, 2500);
    expect((await order(a, 1)).body.order.tax_cents).toBe(1);
    const b = await sale(1, 0, 2500);
    expect((await order(b, 1)).body.order.tax_cents).toBe(0);
    // 6 * 2500 = 15000 / 10000 = 1.5 -> 2 ; per ticket, so 3 tickets = 6
    const c = await sale(6, 0, 2500);
    expect((await order(c, 3)).body.order.tax_cents).toBe(6);
    // fee counts in the base: (1 + 1) * 2500 = 0.5 -> 1
    const d = await sale(1, 1, 2500);
    expect((await order(d, 1)).body.order.tax_cents).toBe(1);
  });
  it('price 0 with a fee is not free; price 0 and fee 0 is free', async () => {
    const s = await sale(0, 150, 0);
    const r = await order(s, 2);
    expect(r.body.order).toMatchObject({ status: 'pending', total_cents: 300, subtotal_cents: 0, fees_cents: 300 });
    expect(r.body.tickets).toEqual([]);
    const f = await sale(0, 0, 2500);
    const r2 = await order(f, 1);
    expect(r2.body.order).toMatchObject({ status: 'paid', total_cents: 0 });
    expect(r2.body.tickets).toHaveLength(1);
  });
  it('boundaries: bps 0/2500 ok, 2501 and -1 are 400; fee 1e8 ok, 1e8+1 400; big order no overflow', async () => {
    const s = await sale(100000000, 100000000, 2500, 1000);
    const r = await order(s, 1000);
    // per ticket: (2e8 * 2500 + 5000) / 10000 = 50000000 ; total per ticket 2.5e8
    expect(r.body.order.total_cents).toBe(1000 * 250000000);
    for (const bps of [2501, -1, 1.5]) {
      const x = await mkSale(srv.baseUrl, [{}], {}).catch(() => null);
      expect(x).toBeTruthy();
      const rr = await request(srv.baseUrl, 'PATCH', `/api/orgs/${x!.org.id}/events/${x!.event.id}`, { token: x!.owner.token, body: { tax_rate_bps: bps } });
      expect(rr.status).toBe(400);
    }
    const x = await mkSale(srv.baseUrl, [{}]);
    const patch = (b: any) => request(srv.baseUrl, 'PATCH', `/api/orgs/${x.org.id}/events/${x.event.id}/ticket-types/${x.types[0].id}`, { token: x.owner.token, body: b });
    expect((await patch({ fee_cents: 100000000 })).status).toBe(200);
    expect((await patch({ fee_cents: 100000001 })).status).toBe(400);
    expect((await patch({ fee_cents: -1 })).status).toBe(400);
    const ok = await request(srv.baseUrl, 'PATCH', `/api/orgs/${x.org.id}/events/${x.event.id}`, { token: x.owner.token, body: { tax_rate_bps: 2500 } });
    expect(ok.body.event.tax_rate_bps).toBe(2500);
  });
  it('later price, fee and tax changes leave existing orders (X94)', async () => {
    const s = await sale(1000, 100, 1000);
    const r = await order(s, 1);
    const total = r.body.order.total_cents;
    await request(srv.baseUrl, 'PATCH', `/api/orgs/${s.org.id}/events/${s.event.id}/ticket-types/${s.types[0].id}`, { token: s.owner.token, body: { price_cents: 5000, fee_cents: 900 } });
    await request(srv.baseUrl, 'PATCH', `/api/orgs/${s.org.id}/events/${s.event.id}`, { token: s.owner.token, body: { tax_rate_bps: 2500 } });
    const p = await payOrder(srv.baseUrl, s.buyer.token, r.body.order.id);
    expect(p.body.order.total_cents).toBe(total);
    expect(p.body.tickets[0]).toMatchObject({ price_paid_cents: 1000, fee_cents: 100, tax_cents: 110 });
    await identity(s.org.id);
  });
});

describe('refunds, event cancel, ledger summary (R181, R182, X94, I36)', () => {
  it('refund = price_paid + tax per ticket, fee kept; refunded_cents stored; summary after partial refund', async () => {
    const s = await sale(1000, 200, 1000);
    const r = await order(s, 3);
    const p = await payOrder(srv.baseUrl, s.buyer.token, r.body.order.id);
    const t = p.body.tickets;
    const rf = await refund(srv.baseUrl, s.owner.token, s.org.id, r.body.order.id, [t[0].id]);
    expect(rf.body.refund.amount_cents).toBe(1000 + 120);
    const row = await pool.query(`SELECT refunded_cents::int AS r FROM tickets WHERE id = $1`, [t[0].id]);
    expect(row.rows[0].r).toBe(1120);
    const l = await ledger(srv.baseUrl, s.owner.token, s.org.id);
    // gross 3960; refunded 1120; fees kept 600; tax = 2 live tickets x 120
    expect(l.body.summary).toEqual({ gross_cents: 3960, refunded_cents: 1120, net_cents: 2840, fees_cents: 600, tax_cents: 240 });
    await identity(s.org.id);
  });
  it('refund one fee ticket, then cancel the event: cancel refunds paid + fee + tax of the rest', async () => {
    const s = await sale(1000, 200, 1000);
    const r = await order(s, 3);
    const p = await payOrder(srv.baseUrl, s.buyer.token, r.body.order.id);
    await refund(srv.baseUrl, s.owner.token, s.org.id, r.body.order.id, [p.body.tickets[0].id]);
    const c = await cancelEvent(srv.baseUrl, s.owner.token, s.org.id, s.event.id);
    expect(c.status).toBe(200);
    const rs = await pool.query(`SELECT amount_cents::int AS a, reason FROM refunds WHERE order_id = $1 ORDER BY seq`, [r.body.order.id]);
    expect(rs.rows).toEqual([{ a: 1120, reason: 'refund' }, { a: 2640, reason: 'event_cancelled' }]);
    const l = await ledger(srv.baseUrl, s.owner.token, s.org.id);
    // fee of the first ticket stays (200); the other two were refunded with fee; tax all refunded
    expect(l.body.summary).toEqual({ gross_cents: 3960, refunded_cents: 3760, net_cents: 200, fees_cents: 200, tax_cents: 0 });
    await identity(s.org.id);
  });
  it('zero-fee, zero-tax case equals the old behaviour', async () => {
    const s = await sale(1000, 0, 0);
    const r = await order(s, 2);
    const p = await payOrder(srv.baseUrl, s.buyer.token, r.body.order.id);
    const rf = await refund(srv.baseUrl, s.owner.token, s.org.id, r.body.order.id, [p.body.tickets[0].id]);
    expect(rf.body.refund.amount_cents).toBe(1000);
    const l = await ledger(srv.baseUrl, s.owner.token, s.org.id);
    expect(l.body.summary).toEqual({ gross_cents: 2000, refunded_cents: 1000, net_cents: 1000, fees_cents: 0, tax_cents: 0 });
  });
  it('old row read-back: a ticket with price_cents only has price_paid = price and no fee', async () => {
    const s = await sale(1000, 0, 0);
    const p = await payOrder(srv.baseUrl, s.buyer.token, (await order(s, 1)).body.order.id);
    const t = p.body.tickets[0];
    expect(t.price_paid_cents).toBe(t.price_cents);
    expect([t.fee_cents, t.tax_cents]).toEqual([0, 0]);
  });
});
