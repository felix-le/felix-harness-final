import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, uniqueEmail, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkFx, buyFree, ticketsOf } from './helpers/checkin-attendees-export.js';
import { mkWebhook } from './helpers/webhook-registry.js';

let srv: TestServer;
beforeAll(async () => { await setupDb(); srv = await startServer(); });
afterAll(async () => { await srv.close(); await closeDb(); });
const req = (m: string, p: string, token: string | undefined, body?: unknown) => request(srv.baseUrl, m, p, { token, body });
const evs = async (orgId: string) =>
  (await pool.query(`SELECT e.payload, j.webhook_id FROM webhook_events e LEFT JOIN webhook_jobs j ON j.event_id = e.id WHERE e.org_id = $1 AND e.type = 'ticket.transferred'`, [orgId])).rows;

describe('X100 ticket.transferred webhook', () => {
  it('is subscribable; fires once per transfer; no code; from/to emails; none on failed transfer', async () => {
    const fx: any = await mkFx(srv.baseUrl);
    const w = await mkWebhook(srv.baseUrl, fx.owner.token, fx.org.id, 'http://127.0.0.1:9/h', ['ticket.transferred']);
    expect(w.status).toBe(201);
    const buyer = await buyFree(srv.baseUrl, fx, 'Buyer');
    const t = (await ticketsOf(fx.event.id))[0];
    const to = uniqueEmail('Rcpt').toUpperCase();
    expect((await req('POST', `/api/tickets/${t.id}/transfer`, buyer.token, { to_email: 'not-an-email' })).status).toBe(400);
    expect(await evs(fx.org.id)).toHaveLength(0);
    expect((await req('POST', `/api/tickets/${t.id}/transfer`, buyer.token, { to_email: to })).status).toBe(200);
    const rows = await evs(fx.org.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].webhook_id).toBe(w.body.webhook.id);
    const p = JSON.parse(rows[0].payload);
    expect(p.type).toBe('ticket.transferred');
    expect(p.data.ticket.code).toBeUndefined();
    expect(p.data.ticket.id).toBe(t.id);
    expect(p.data.ticket.transfer_count).toBe(1);
    expect(p.data.ticket.holder_email).toBe(to.toLowerCase());
    expect(p.data.from_email).toBe(t.holder_email.toLowerCase());
    expect(p.data.to_email).toBe(to.toLowerCase());
  });
});
