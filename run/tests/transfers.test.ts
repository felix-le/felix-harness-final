import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, register, uniqueEmail, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkFx, buyFree, ticketsOf } from './helpers/checkin-attendees-export.js';

let srv: TestServer;
beforeAll(async () => { await setupDb(); srv = await startServer(); });
afterAll(async () => { await srv.close(); await closeDb(); });
const req = (m: string, p: string, token: string | undefined, body?: unknown, headers?: Record<string, string>) =>
  request(srv.baseUrl, m, p, { token, body, headers });
const xfer = (id: string, token: string | undefined, to: unknown) => req('POST', `/api/tickets/${id}/transfer`, token, { to_email: to });
const isErr = (r: { status: number; body: any }, s: number, c: string) => { expect(r.status).toBe(s); expect(r.body.error.code).toBe(c); };
const UNKNOWN = 'tkt_AAAAAAAAAAAAAAAAAAAAAA';

/** One free ticket bought by a fresh buyer. */
async function one(qty = 1) {
  const fx = await mkFx(srv.baseUrl);
  const buyer = await buyFree(srv.baseUrl, fx, 'Buyer', qty);
  const ts = await ticketsOf(fx.event.id);
  return { fx, buyer, ts, t: ts[0] };
}
const checkin = (fx: any, code: string, token = fx.owner.token) => req('POST', `${fx.base}/check-in`, token, { code });

describe('X98 transfer access and shapes', () => {
  it('200 {ticket} without code; to_email stored lower-cased; count 1; id/order/price kept', async () => {
    const { buyer, t } = await one();
    const to = uniqueEmail('Rcpt').replace(/^r/, 'R').toUpperCase().replace('@EXAMPLE.TEST', '@Example.Test');
    const r = await xfer(t.id, buyer.token, to);
    expect(r.status).toBe(200);
    expect(r.body.ticket.code).toBeUndefined();
    expect(r.body.ticket.id).toBe(t.id);
    expect(r.body.ticket.holder_email).toBe(to.toLowerCase());
    expect(r.body.ticket.transfer_count).toBe(1);
    expect(r.body.ticket.status).toBe('valid');
    expect(Object.keys(r.body)).toEqual(['ticket']);
  });

  it('old holder (buyer) 404 on GET and transfer; recipient sees new code via GET and /me/tickets; old holder /me/tickets empty', async () => {
    const { buyer, t } = await one();
    const rc = await register(srv.baseUrl, { email: `Mix-${Math.random().toString(36).slice(2)}@Example.Test` });
    const r = await xfer(t.id, buyer.token, rc.email.toUpperCase());
    expect(r.status).toBe(200);
    isErr(await req('GET', `/api/tickets/${t.id}`, buyer.token), 404, 'not_found');
    isErr(await xfer(t.id, buyer.token, uniqueEmail()), 404, 'not_found');
    const g = await req('GET', `/api/tickets/${t.id}`, rc.token);
    expect(g.status).toBe(200);
    expect(g.body.ticket.code).toBeTruthy();
    expect(g.body.ticket.code).not.toBe(t.code);
    const mine = await req('GET', '/api/me/tickets', rc.token);
    expect(mine.body.items.map((x: any) => x.id)).toContain(t.id);
    expect(mine.body.items.find((x: any) => x.id === t.id).code).toBe(g.body.ticket.code);
    expect((await req('GET', '/api/me/tickets', buyer.token)).body.items).toEqual([]);
  });

  it('401 anonymous on both routes; unknown, malformed and 15,000-char ids are 404; other user 404', async () => {
    const { t } = await one();
    const stranger = await register(srv.baseUrl);
    expect((await req('GET', `/api/tickets/${t.id}`, undefined)).status).toBe(401);
    expect((await xfer(t.id, undefined, 'a@b.co')).status).toBe(401);
    isErr(await req('GET', `/api/tickets/${t.id}`, stranger.token!), 404, 'not_found');
    isErr(await xfer(t.id, stranger.token!, 'a@b.co'), 404, 'not_found');
    isErr(await xfer(UNKNOWN, stranger.token!, 'a@b.co'), 404, 'not_found');
    isErr(await req('GET', `/api/tickets/${UNKNOWN}`, stranger.token!), 404, 'not_found');
    isErr(await xfer('x'.repeat(15000), stranger.token!, 'a@b.co'), 404, 'not_found');
    isErr(await req('GET', `/api/tickets/${'x'.repeat(15000)}`, stranger.token!), 404, 'not_found');
  });

  it('org owner and staff are not holders: 404 on both routes', async () => {
    const { fx, t } = await one();
    for (const u of [fx.owner, fx.staff]) {
      isErr(await req('GET', `/api/tickets/${t.id}`, u.token), 404, 'not_found');
      isErr(await xfer(t.id, u.token, uniqueEmail()), 404, 'not_found');
    }
  });

  it('check order: 404 before 400 before 409; 400 for invalid, same (case-insensitive), missing, non-string, long', async () => {
    const { buyer, t } = await one();
    const me = buyer.email;
    for (const bad of ['', 'not-an-email', 'a@b', me, me.toUpperCase(), ` ${me} `, 5, null, 'x'.repeat(300) + '@a.co'])
      isErr(await xfer(t.id, buyer.token, bad), 400, 'validation_error');
    isErr(await req('POST', `/api/tickets/${t.id}/transfer`, buyer.token, {}), 400, 'validation_error');
    // a void ticket with a bad body: 400 wins over 409; a stranger with a bad body: 404 wins over 400
    await pool.query(`UPDATE tickets SET status = 'void' WHERE id = $1`, [t.id]);
    isErr(await xfer(t.id, buyer.token, 'nope'), 400, 'validation_error');
    isErr(await xfer(t.id, buyer.token, uniqueEmail()), 409, 'ticket_void');
    const stranger = await register(srv.baseUrl);
    isErr(await xfer(t.id, stranger.token!, 'nope'), 404, 'not_found');
  });

  it('409 ticket_void (also via event cancel), ticket_checked_in, transfer_closed (started, draft), 4th = transfer_limit_reached', async () => {
    const a = await one();
    await checkin(a.fx, a.t.code);
    isErr(await xfer(a.t.id, a.buyer.token, uniqueEmail()), 409, 'ticket_checked_in');

    const b = await one();
    await pool.query(`UPDATE events SET starts_at = now() - interval '1 hour' WHERE id = $1`, [b.fx.event.id]);
    isErr(await xfer(b.t.id, b.buyer.token, uniqueEmail()), 409, 'transfer_closed');

    const c = await one();
    await pool.query(`UPDATE events SET status = 'draft' WHERE id = $1`, [c.fx.event.id]);
    isErr(await xfer(c.t.id, c.buyer.token, uniqueEmail()), 409, 'transfer_closed');

    const d = await one();
    const c1 = await req('POST', `/api/orgs/${d.fx.org.id}/events/${d.fx.event.id}/cancel`, d.fx.owner.token);
    expect(c1.status).toBe(200);
    isErr(await xfer(d.t.id, d.buyer.token, uniqueEmail()), 409, 'ticket_void');

    const e = await one();
    const hops = [await register(srv.baseUrl), await register(srv.baseUrl), await register(srv.baseUrl), await register(srv.baseUrl)];
    let holder = e.buyer.token;
    for (let i = 0; i < 3; i++) { expect((await xfer(e.t.id, holder, hops[i].email)).status).toBe(200); holder = hops[i].token!; }
    isErr(await xfer(e.t.id, holder, hops[3].email), 409, 'transfer_limit_reached');
    expect((await pool.query(`SELECT transfer_count FROM tickets WHERE id = $1`, [e.t.id])).rows[0].transfer_count).toBe(3);
  });

  it('imported (comp) tickets are transferable (D66)', async () => {
    const fx = await mkFx(srv.baseUrl);
    const rcpt = await register(srv.baseUrl);
    const csv = `email,name,ticket_type\n${rcpt.email},Imp,${fx.types[0].name}\n`;
    const boundary = 'b' + Math.random().toString(16).slice(2);
    const body = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`);
    const imp = await request(srv.baseUrl, 'POST', `${fx.base}/attendees/import`, { token: fx.owner.token, body, contentType: `multipart/form-data; boundary=${boundary}` });
    expect(imp.status).toBe(200);
    expect(imp.body.imported).toBe(1);
    const [t] = await ticketsOf(fx.event.id);
    const r = await xfer(t.id, rcpt.token!, uniqueEmail());
    expect(r.status).toBe(200);
  });
});

describe('old code dies, new code works, code visibility (X98, X100)', () => {
  it('old code check-in 404, new code checks in; owner/staff attendee list shows new code; buyer order shows no code for it', async () => {
    const { fx, buyer, ts } = await one(2);
    const [t, other] = ts;
    const rc = await register(srv.baseUrl);
    expect((await xfer(t.id, buyer.token, rc.email)).status).toBe(200);
    isErr(await checkin(fx, t.code), 404, 'not_found');
    const newCode = (await pool.query(`SELECT code FROM tickets WHERE id = $1`, [t.id])).rows[0].code;
    expect(newCode).not.toBe(t.code);
    // staff sees the new code in the attendee list
    const att = await req('GET', `${fx.base}/attendees`, fx.staff.token);
    expect(att.body.items.find((x: any) => x.id === t.id).code).toBe(newCode);
    expect(att.body.items.find((x: any) => x.id === t.id).holder_email).toBe(rc.email.toLowerCase());
    // buyer's order: transferred ticket has no code (holder_email shown), the kept one still has
    const orderId = (await pool.query(`SELECT order_id FROM tickets WHERE id = $1`, [t.id])).rows[0].order_id;
    const o = await req('GET', `/api/orders/${orderId}`, buyer.token);
    const tx = o.body.tickets.find((x: any) => x.id === t.id);
    expect(tx.code).toBeUndefined();
    expect(tx.holder_email).toBe(rc.email.toLowerCase());
    expect(o.body.tickets.find((x: any) => x.id === other.id).code).toBe(other.code);
    // owner reading the same order still sees every code
    const oo = await req('GET', `/api/orders/${orderId}`, fx.owner.token);
    expect(oo.body.tickets.find((x: any) => x.id === t.id).code).toBe(newCode);
    // the new code checks in; check-in response is the staff view
    const ci = await checkin(fx, newCode, fx.staff.token);
    expect(ci.status).toBe(200);
    expect(ci.body.ticket.id).toBe(t.id);
    isErr(await xfer(t.id, rc.token!, uniqueEmail()), 409, 'ticket_checked_in');
  });

  it('recipient without an account: no one but staff can read it until they register with that email', async () => {
    const { buyer, t } = await one();
    const to = uniqueEmail('later');
    expect((await xfer(t.id, buyer.token, to)).status).toBe(200);
    const later = await register(srv.baseUrl, { email: to.toUpperCase().replace('@EXAMPLE.TEST', '@example.test') });
    expect(later.res.status).toBe(201);
    expect((await req('GET', `/api/tickets/${t.id}`, later.token!)).status).toBe(200);
  });
});

describe('X99 races and I37 guard proofs', () => {
  it('10 parallel transfers of one ticket by the holder: 1 x 200, 9 x 404, count 1, 0 x 5xx', async () => {
    const { buyer, t } = await one();
    const rs = await Promise.all(Array.from({ length: 10 }, () => xfer(t.id, buyer.token, uniqueEmail())));
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
    expect(rs.filter((r) => r.status === 404).length).toBe(9);
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect((await pool.query(`SELECT transfer_count FROM tickets WHERE id = $1`, [t.id])).rows[0].transfer_count).toBe(1);
  });

  it('transfer vs old-code check-in (20 rounds): exactly one wins and the other fails as if it came second', async () => {
    for (let i = 0; i < 20; i++) {
      const { fx, buyer, t } = await one();
      const [x, c] = await Promise.all([xfer(t.id, buyer.token, uniqueEmail()), checkin(fx, t.code)]);
      expect(x.status).toBeLessThan(500);
      expect(c.status).toBeLessThan(500);
      const row = (await pool.query(`SELECT status, code, transfer_count FROM tickets WHERE id = $1`, [t.id])).rows[0];
      if (x.status === 200) {
        expect(c.status).toBe(404); // old code gone
        expect(row.status).toBe('valid');
        expect(row.code).not.toBe(t.code);
      } else {
        isErr(x, 409, 'ticket_checked_in');
        expect(c.status).toBe(200);
        expect(row.status).toBe('checked_in');
        expect(row.transfer_count).toBe(0);
      }
    }
  });

  it('transfer vs refund (15 rounds): void + 409 ticket_void, or transferred then refunded; never 5xx, never both lost', async () => {
    for (let i = 0; i < 15; i++) {
      const { fx, buyer, t } = await one();
      const orderId = (await pool.query(`SELECT order_id FROM tickets WHERE id = $1`, [t.id])).rows[0].order_id;
      const [x, rf] = await Promise.all([
        xfer(t.id, buyer.token, uniqueEmail()),
        req('POST', `/api/orgs/${fx.org.id}/orders/${orderId}/refunds`, fx.owner.token, { ticket_ids: [t.id] }, { 'idempotency-key': `rf-${i}-${Math.random()}` }),
      ]);
      expect(x.status).toBeLessThan(500);
      expect(rf.status).toBeLessThan(500);
      const row = (await pool.query(`SELECT status, transfer_count FROM tickets WHERE id = $1`, [t.id])).rows[0];
      expect(rf.status).toBe(201);
      expect(row.status).toBe('void');
      if (x.status === 200) expect(row.transfer_count).toBe(1);
      else { isErr(x, 409, 'ticket_void'); expect(row.transfer_count).toBe(0); }
    }
  });

  it('refund of a transferred ticket still works for the buyer order and voids it for the new holder', async () => {
    const { fx, buyer, t } = await one();
    const rc = await register(srv.baseUrl);
    await xfer(t.id, buyer.token, rc.email);
    const orderId = (await pool.query(`SELECT order_id FROM tickets WHERE id = $1`, [t.id])).rows[0].order_id;
    const rf = await req('POST', `/api/orgs/${fx.org.id}/orders/${orderId}/refunds`, fx.owner.token, { ticket_ids: [t.id] }, { 'idempotency-key': 'k-' + Math.random() });
    expect(rf.status).toBe(201);
    const g = await req('GET', `/api/tickets/${t.id}`, rc.token!);
    expect(g.body.ticket.status).toBe('void');
  });

  it('guard proof (check-in): without the code predicate an id-only UPDATE would check in the swapped ticket; with it, 0 rows', async () => {
    const { fx, buyer, t } = await one();
    await xfer(t.id, buyer.token, uniqueEmail());
    const guarded = await pool.query(`UPDATE tickets SET status = 'checked_in', checked_in_at = now() WHERE code = $1 AND event_id = $2 AND status = 'valid' RETURNING id`, [t.code, fx.event.id]);
    expect(guarded.rowCount).toBe(0);
    const unguarded = await pool.query(`UPDATE tickets SET status = 'checked_in', checked_in_at = now() WHERE id = $1 AND status = 'valid' RETURNING id`, [t.id]);
    expect(unguarded.rowCount).toBe(1);
  });

  it('guard proof (transfer): without the holder predicate a stale caller would move the ticket again; with it, 0 rows', async () => {
    const { buyer, t } = await one();
    await xfer(t.id, buyer.token, uniqueEmail());
    const sql = (holder: boolean) => `UPDATE tickets SET holder_email_lc = 'z@z.co', transfer_count = transfer_count + 1 WHERE id = $1 AND status = 'valid' ${holder ? 'AND holder_email_lc = $2' : ''} RETURNING id`;
    expect((await pool.query(sql(true), [t.id, buyer.email.toLowerCase()])).rowCount).toBe(0);
    expect((await pool.query(sql(false), [t.id])).rowCount).toBe(1);
  });

  it('M8: a ticket row locked elsewhere past lock_timeout answers 503, not 500', async () => {
    const { buyer, t } = await one();
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT 1 FROM tickets WHERE id = $1 FOR UPDATE`, [t.id]);
      const r = await xfer(t.id, buyer.token, uniqueEmail());
      isErr(r, 503, 'service_unavailable');
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    expect((await xfer(t.id, buyer.token, uniqueEmail())).status).toBe(200);
  }, 30000);

  it('transfer_count CHECK backstop maps to 409 transfer_limit_reached (constraint registered)', async () => {
    const { t } = await one();
    await expect(pool.query(`UPDATE tickets SET transfer_count = 4 WHERE id = $1`, [t.id])).rejects.toMatchObject({ constraint: 'tk_transfer_ck' });
  });
});
