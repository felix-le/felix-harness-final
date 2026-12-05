import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb } from './helpers/db.js';
import { mkFx, buyFree, ticketsOf, voidTicket } from './helpers/checkin-attendees-export.js';

let srv: TestServer;
beforeAll(async () => { await setupDb(); srv = await startServer(); });
afterAll(async () => { await srv.close(); await closeDb(); });
const get = (p: string, token?: string) => request(srv.baseUrl, 'GET', p, { token });
const isErr = (r: { status: number; body: any }, s: number, c: string) => { expect(r.status).toBe(s); expect(r.body.error.code).toBe(c); };

describe('attendees list', () => {
  it('lists all statuses incl. void, with holder, oldest first, paginated', async () => {
    const fx = await mkFx(srv.baseUrl);
    await buyFree(srv.baseUrl, fx, 'Ann', 3);
    const ts = await ticketsOf(fx.event.id);
    await voidTicket(ts[2].id);
    const r = await get(`${fx.base}/attendees`, fx.staff.token);
    expect(r.status).toBe(200);
    expect(r.body.items.map((t: any) => t.id)).toEqual(ts.map((t) => t.id));
    expect(r.body.items[2].status).toBe('void');
    expect(r.body.items[0].holder_name).toBe('Ann');
    expect(r.body.items[0].ticket_type_name).toBe('GA');
    expect(r.body.next_cursor).toBeNull();
    const p1 = await get(`${fx.base}/attendees?limit=2`, fx.owner.token);
    expect(p1.body.items.length).toBe(2);
    expect(p1.body.next_cursor).toBeTruthy();
    const p2 = await get(`${fx.base}/attendees?limit=2&cursor=${p1.body.next_cursor}`, fx.owner.token);
    expect(p2.body.items.map((t: any) => t.id)).toEqual([ts[2].id]);
    isErr(await get(`${fx.base}/attendees?limit=0`, fx.owner.token), 400, 'validation_error');
  });

  it('?q= case-insensitive substring of name or email; % and _ literal; <=200 chars', async () => {
    const fx = await mkFx(srv.baseUrl);
    const a = await buyFree(srv.baseUrl, fx, 'Zed 100%_Fun');
    await buyFree(srv.baseUrl, fx, 'Plain Name');
    const names = async (q: string) => (await get(`${fx.base}/attendees?q=${encodeURIComponent(q)}`, fx.owner.token)).body.items.map((t: any) => t.holder_name);
    expect(await names('zED 100')).toEqual(['Zed 100%_Fun']);
    expect(await names('%')).toEqual(['Zed 100%_Fun']);
    expect(await names('_')).toEqual(['Zed 100%_Fun']);
    expect(await names('0%_F')).toEqual(['Zed 100%_Fun']);
    expect(await names('PLAIN')).toEqual(['Plain Name']);
    expect(await names(a.email.toUpperCase().slice(0, 12))).toEqual(['Zed 100%_Fun']);
    expect(await names('\\')).toEqual([]);
    expect((await names('nomatch'))).toEqual([]);
    isErr(await get(`${fx.base}/attendees?q=${'a'.repeat(201)}`, fx.owner.token), 400, 'validation_error');
    expect((await get(`${fx.base}/attendees?q=${'a'.repeat(200)}`, fx.owner.token)).status).toBe(200);
  });

  it('cursor bound to the q filter; 404 outsider/unknown; 401', async () => {
    const fx = await mkFx(srv.baseUrl);
    await buyFree(srv.baseUrl, fx, 'Ann', 3);
    const p1 = await get(`${fx.base}/attendees?limit=1&q=ann`, fx.owner.token);
    isErr(await get(`${fx.base}/attendees?limit=1&q=bob&cursor=${p1.body.next_cursor}`, fx.owner.token), 400, 'validation_error');
    isErr(await get(`${fx.base}/attendees`, fx.outsider.token), 404, 'not_found');
    isErr(await get(`/api/orgs/${fx.org.id}/events/evt_nope/attendees`, fx.owner.token), 404, 'not_found');
    const other = await mkFx(srv.baseUrl);
    isErr(await get(`/api/orgs/${fx.org.id}/events/${other.event.id}/attendees`, fx.owner.token), 404, 'not_found');
    expect((await get(`${fx.base}/attendees`)).status).toBe(401);
  });
});
