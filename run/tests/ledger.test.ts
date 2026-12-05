import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, addMember } from './helpers/orgs.js';
import { refund, ledger, mkPaid } from './helpers/refunds-ledger.js';
import { mkSale, placeOrder } from './helpers/orders-create.js';
import { payOrder } from './helpers/pay-cancel-expiry.js';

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

describe('ledger (R93-R103)', () => {
  it('empty ledger: zero summary', async () => {
    const s = await mkSale(srv.baseUrl);
    const r = await ledger(srv.baseUrl, s.owner.token, s.org.id);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ items: [], next_cursor: null, summary: { gross_cents: 0, refunded_cents: 0, net_cents: 0, fees_cents: 0, tax_cents: 0 } });
  });
  it('auth: 401, non-member 404, staff 403, bad query 400', async () => {
    const s = await mkSale(srv.baseUrl);
    isErr(await ledger(srv.baseUrl, undefined, s.org.id), 401, 'unauthenticated');
    isErr(await ledger(srv.baseUrl, s.buyer.token, s.org.id), 404, 'not_found');
    isErr(await ledger(srv.baseUrl, s.owner.token, 'org_nope'), 404, 'not_found');
    const staff = await mkUser(srv.baseUrl);
    await addMember(srv.baseUrl, s.owner.token, s.org.id, staff.email, 'staff');
    isErr(await ledger(srv.baseUrl, staff.token, s.org.id), 403, 'forbidden');
    isErr(await ledger(srv.baseUrl, s.owner.token, s.org.id, '?limit=0'), 400, 'validation_error');
    isErr(await ledger(srv.baseUrl, s.owner.token, s.org.id, '?cursor=junk'), 400, 'validation_error');
  });
  it('entries oldest first with summary covering the whole org, whatever the page', async () => {
    const p = await mkPaid(srv.baseUrl, 3, 1000);
    const p2 = await request(srv.baseUrl, 'POST', `/api/events/${p.event.id}/orders`, {
      token: p.buyer.token, headers: { 'idempotency-key': 'k' + Math.random() }, body: { items: [{ ticket_type_id: p.ttId, quantity: 2 }] },
    });
    await payOrder(srv.baseUrl, p.buyer.token, p2.body.order.id);
    await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id]);
    const all = await ledger(srv.baseUrl, p.owner.token, p.org.id);
    expect(all.body.items.map((e: any) => e.type)).toEqual(['payment', 'payment', 'refund']);
    expect(all.body.items[0]).toMatchObject({ order_id: p.order.id, type: 'payment', amount_cents: 3000 });
    expect(Object.keys(all.body.items[0]).sort()).toEqual(['amount_cents', 'created_at', 'id', 'order_id', 'type']);
    expect(all.body.summary).toEqual({ gross_cents: 5000, refunded_cents: 1000, net_cents: 4000, fees_cents: 0, tax_cents: 0 });
    const pg1 = await ledger(srv.baseUrl, p.owner.token, p.org.id, '?limit=2');
    expect(pg1.body.items).toHaveLength(2);
    expect(pg1.body.next_cursor).toBeTruthy();
    expect(pg1.body.summary).toEqual(all.body.summary);
    const pg2 = await ledger(srv.baseUrl, p.owner.token, p.org.id, `?limit=2&cursor=${pg1.body.next_cursor}`);
    expect(pg2.body.items).toHaveLength(1);
    expect(pg2.body.next_cursor).toBeNull();
    expect(pg2.body.items[0].id).toBe(all.body.items[2].id);
  });
  it('one org never sees another org entries', async () => {
    const a = await mkPaid(srv.baseUrl, 1, 400);
    const b = await mkPaid(srv.baseUrl, 1, 900);
    const la = await ledger(srv.baseUrl, a.owner.token, a.org.id);
    expect(la.body.items).toHaveLength(1);
    expect(la.body.summary.gross_cents).toBe(400);
    isErr(await ledger(srv.baseUrl, a.owner.token, b.org.id), 404, 'not_found');
  });
  it('R103: ledger balances after concurrent buying and refunding', async () => {
    const s = await mkSale(srv.baseUrl, [{ price_cents: 250, quantity: 100 }, { price_cents: 0, quantity: 10 }]);
    const buyers = await Promise.all(Array.from({ length: 8 }, () => mkUser(srv.baseUrl)));
    const bought = await Promise.all(
      buyers.map(async (b, i) => {
        const o = await placeOrder(srv.baseUrl, b.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 3 }]);
        if (i % 4 === 3) return null;
        const pay = await payOrder(srv.baseUrl, b.token, o.body.order.id);
        return { id: o.body.order.id, tickets: pay.body.tickets as any[] };
      }),
    );
    const paid = bought.filter(Boolean) as { id: string; tickets: any[] }[];
    const calls = paid.flatMap((o) => [
      refund(srv.baseUrl, s.owner.token, s.org.id, o.id, [o.tickets[0].id]),
      refund(srv.baseUrl, s.owner.token, s.org.id, o.id, [o.tickets[0].id, o.tickets[1].id]),
      refund(srv.baseUrl, s.owner.token, s.org.id, o.id, [o.tickets[2].id]),
    ]);
    const rs = await Promise.all(calls);
    for (const r of rs) expect([201, 409]).toContain(r.status);
    const sum = (await ledger(srv.baseUrl, s.owner.token, s.org.id, '?limit=100')).body.summary;
    const dbq = await pool.query(
      `SELECT (SELECT COALESCE(sum(total_cents),0) FROM orders WHERE org_id = $1 AND paid_at IS NOT NULL)::int AS gross,
              (SELECT COALESCE(sum(t.price_cents),0) FROM tickets t JOIN refund_tickets rt ON rt.ticket_id = t.id WHERE t.event_id = $2 AND t.status = 'void')::int AS refunded`,
      [s.org.id, s.event.id],
    );
    expect(sum.gross_cents).toBe(dbq.rows[0].gross);
    expect(sum.refunded_cents).toBe(dbq.rows[0].refunded);
    expect(sum.net_cents).toBe(sum.gross_cents - sum.refunded_cents);
    expect(sum.refunded_cents).toBeLessThanOrEqual(sum.gross_cents);
    const sold = await pool.query(`SELECT tt.id FROM ticket_types tt WHERE tt.event_id = $1 AND tt.sold_qty <> (SELECT count(*) FROM tickets t WHERE t.ticket_type_id = tt.id AND t.status <> 'void')`, [s.event.id]);
    expect(sold.rowCount).toBe(0);
  });
  it('append-only still holds for refund entries (I5)', async () => {
    const p = await mkPaid(srv.baseUrl, 1, 100);
    await refund(srv.baseUrl, p.owner.token, p.org.id, p.order.id, [p.tickets[0].id]);
    await expect(pool.query(`UPDATE ledger_entries SET amount_cents = 5 WHERE order_id = $1 AND type = 'refund'`, [p.order.id])).rejects.toThrow();
    await expect(pool.query(`DELETE FROM ledger_entries WHERE order_id = $1`, [p.order.id])).rejects.toThrow();
  });
});
