import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkFx, buyFree, ticketsOf, voidTicket } from './helpers/checkin-attendees-export.js';

let srv: TestServer;
beforeAll(async () => { await setupDb(); srv = await startServer(); });
afterAll(async () => { await srv.close(); await closeDb(); });
const post = (p: string, token: string | undefined, body: unknown) => request(srv.baseUrl, 'POST', p, { token, body });
const isErr = (r: { status: number; body: any }, s: number, c: string) => { expect(r.status).toBe(s); expect(r.body.error.code).toBe(c); };

describe('check-in', () => {
  it('valid ticket -> 200 checked_in with timestamp; second -> 409; void -> 409', async () => {
    const fx = await mkFx(srv.baseUrl);
    await buyFree(srv.baseUrl, fx, 'A', 2);
    const [t1, t2] = await ticketsOf(fx.event.id);
    const r = await post(`${fx.base}/check-in`, fx.staff.token, { code: t1.code });
    expect(r.status).toBe(200);
    expect(r.body.ticket.status).toBe('checked_in');
    expect(r.body.ticket.checked_in_at).toMatch(/Z$/);
    expect(r.body.ticket.id).toBe(t1.id);
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, { code: t1.code }), 409, 'already_checked_in');
    await voidTicket(t2.id);
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, { code: t2.code }), 409, 'ticket_void');
  });

  it('404 unknown code, other event code, outsider, unknown org/event; 400 bad body; 401', async () => {
    const fx = await mkFx(srv.baseUrl);
    const other = await mkFx(srv.baseUrl);
    await buyFree(srv.baseUrl, other);
    const [ot] = await ticketsOf(other.event.id);
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, { code: 'nope' }), 404, 'not_found');
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, { code: ot.code }), 404, 'not_found');
    isErr(await post(`${fx.base}/check-in`, fx.outsider.token, { code: ot.code }), 404, 'not_found');
    isErr(await post(`/api/orgs/${fx.org.id}/events/evt_nope/check-in`, fx.owner.token, { code: 'x' }), 404, 'not_found');
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, {}), 400, 'validation_error');
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, { code: '' }), 400, 'validation_error');
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, { code: 'x'.repeat(129) }), 400, 'validation_error');
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, { code: 5 }), 400, 'validation_error');
    expect((await post(`${fx.base}/check-in`, undefined, { code: 'x' })).status).toBe(401);
    // check in of other event's ticket changed nothing
    expect((await ticketsOf(other.event.id))[0].status).toBe('valid');
  });

  it('check-in on a cancelled event returns 409 ticket_void', async () => {
    const fx = await mkFx(srv.baseUrl);
    await buyFree(srv.baseUrl, fx);
    const [t] = await ticketsOf(fx.event.id);
    await pool.query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [fx.event.id]);
    await pool.query(`UPDATE tickets SET status = 'valid' WHERE id = $1`, [t.id]);
    isErr(await post(`${fx.base}/check-in`, fx.owner.token, { code: t.code }), 409, 'ticket_void');
  });

  it('100 parallel check-ins of one code -> exactly one 200, 99 x 409 already_checked_in', async () => {
    const fx = await mkFx(srv.baseUrl);
    await buyFree(srv.baseUrl, fx);
    const [t] = await ticketsOf(fx.event.id);
    const rs = await Promise.all(Array.from({ length: 100 }, (_, i) => post(`${fx.base}/check-in`, i % 2 ? fx.owner.token : fx.staff.token, { code: t.code })));
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
    expect(rs.filter((r) => r.status === 409 && r.body.error.code === 'already_checked_in').length).toBe(99);
    const { rows } = await pool.query(`SELECT status, checked_in_at FROM tickets WHERE id = $1`, [t.id]);
    expect(rows[0].status).toBe('checked_in');
    expect(rows[0].checked_in_at).not.toBeNull();
  });

  it('emits exactly one ticket.checked_in outbox event without code', async () => {
    const fx = await mkFx(srv.baseUrl);
    await buyFree(srv.baseUrl, fx);
    const [t] = await ticketsOf(fx.event.id);
    await Promise.all([1, 2, 3].map(() => post(`${fx.base}/check-in`, fx.owner.token, { code: t.code })));
    const { rows } = await pool.query(`SELECT payload FROM webhook_events WHERE org_id = $1 AND type = 'ticket.checked_in'`, [fx.org.id]);
    expect(rows.length).toBe(1);
    const p = typeof rows[0].payload === 'string' ? JSON.parse(rows[0].payload) : rows[0].payload;
    expect(p.data.ticket.id).toBe(t.id);
    expect(p.data.ticket.code).toBeUndefined();
  });
});
