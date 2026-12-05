import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, mkOrg } from './helpers/orgs.js';
import { evBody, ttBody, mkEvent, mkTicketType, mkTeam, mkPublished } from './helpers/events.js';
import { newId } from '../api/src/ids.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const req = (m: string, p: string, token?: string, body?: unknown) => request(srv.baseUrl, m, p, { token, body });
const isErr = (r: { status: number; body: any }, s: number, c: string) => {
  expect(r.status).toBe(s);
  expect(r.body.error.code).toBe(c);
};
const EVENT_KEYS = ['cover_url', 'created_at', 'description', 'ends_at', 'ends_at_local', 'id', 'org_id', 'starts_at', 'starts_at_local', 'status', 'tax_rate_bps', 'team_id', 'timezone', 'title', 'updated_at'];
const TT_KEYS = ['created_at', 'event_id', 'fee_cents', 'id', 'max_per_order', 'name', 'price_cents', 'quantity', 'remaining', 'sales_end', 'sales_start', 'seated'];

describe('events: create (R41, R53-R56)', () => {
  it('201 draft with exact shape, local + UTC times', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { res, event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    expect(res.status).toBe(201);
    expect(Object.keys(event).sort()).toEqual(EVENT_KEYS);
    expect(event.status).toBe('draft');
    expect(event.id).toMatch(/^evt_[A-Za-z0-9_-]{22}$/);
    expect(event.org_id).toBe(t.org.id);
    expect(event.starts_at_local).toBe('2027-06-10T10:00');
    expect(event.starts_at).toBe('2027-06-10T14:00:00.000Z');
    expect(event.ends_at).toBe('2027-06-10T16:00:00.000Z');
    expect(event.cover_url).toBeNull();
  });
  it('staff may create; description defaults to ""; seconds kept when != 0', async () => {
    const t = await mkTeam(srv.baseUrl);
    const body: any = evBody({ starts_at_local: '2027-06-10T10:00:05' });
    delete body.description;
    const res = await req('POST', `/api/orgs/${t.org.id}/events`, t.staff.token, body);
    expect(res.status).toBe(201);
    expect(res.body.event.description).toBe('');
    expect(res.body.event.starts_at_local).toBe('2027-06-10T10:00:05');
  });
  it('401 / 404 (non-member, unknown, malformed org)', async () => {
    const t = await mkTeam(srv.baseUrl);
    isErr(await req('POST', `/api/orgs/${t.org.id}/events`, undefined, evBody()), 401, 'unauthenticated');
    isErr(await req('POST', `/api/orgs/${t.org.id}/events`, t.outsider.token, evBody()), 404, 'not_found');
    isErr(await req('POST', `/api/orgs/${newId('org')}/events`, t.owner.token, evBody()), 404, 'not_found');
    isErr(await req('POST', `/api/orgs/nope/events`, t.owner.token, evBody()), 404, 'not_found');
    // 404 before 400
    isErr(await req('POST', `/api/orgs/${t.org.id}/events`, t.outsider.token, {}), 404, 'not_found');
  });
  it('400 validation_error', async () => {
    const t = await mkTeam(srv.baseUrl);
    const bad: any[] = [
      {}, 'nope', evBody({ title: '' }), evBody({ title: 'x'.repeat(201) }), evBody({ title: 5 }),
      evBody({ description: 'x'.repeat(5001) }), evBody({ timezone: 'Mars/Olympus' }), evBody({ timezone: '+05:00' }),
      evBody({ starts_at_local: '2027-06-10T10:00Z' }), evBody({ starts_at_local: '2027-06-10T10:00+02:00' }),
      evBody({ starts_at_local: '2027-13-10T10:00' }), evBody({ starts_at_local: '2027-02-30T10:00' }), evBody({ ends_at_local: 7 }),
      evBody({ title: 'a\u0000b' }),
    ];
    for (const b of bad) isErr(await req('POST', `/api/orgs/${t.org.id}/events`, t.owner.token, b), 400, 'validation_error');
  });
  it('400 ends <= starts (R56)', async () => {
    const t = await mkTeam(srv.baseUrl);
    for (const ends of ['2027-06-10T10:00', '2027-06-10T09:59']) {
      isErr(await req('POST', `/api/orgs/${t.org.id}/events`, t.owner.token, evBody({ ends_at_local: ends })), 400, 'validation_error');
    }
  });
  it('400 invalid_local_time in a DST gap, either field (R54)', async () => {
    const t = await mkTeam(srv.baseUrl);
    const gap = { starts_at_local: '2027-03-14T02:30', ends_at_local: '2027-03-14T05:00' };
    isErr(await req('POST', `/api/orgs/${t.org.id}/events`, t.owner.token, evBody(gap)), 400, 'invalid_local_time');
    isErr(await req('POST', `/api/orgs/${t.org.id}/events`, t.owner.token, evBody({ starts_at_local: '2027-03-14T01:00', ends_at_local: '2027-03-14T02:30' })), 400, 'invalid_local_time');
  });
  it('fold resolves to the earlier occurrence (R55)', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id, { starts_at_local: '2027-11-07T01:30', ends_at_local: '2027-11-07T03:00' });
    expect(event.starts_at).toBe('2027-11-07T05:30:00.000Z');
    expect(event.ends_at).toBe('2027-11-07T08:00:00.000Z');
    expect(event.starts_at_local).toBe('2027-11-07T01:30');
  });
});

describe('events: read (R42, R43)', () => {
  it('list: members only, all statuses, paginated', async () => {
    const t = await mkTeam(srv.baseUrl);
    for (let i = 0; i < 3; i++) await mkEvent(srv.baseUrl, t.owner.token, t.org.id, { title: `e${i}` });
    const p1 = await req('GET', `/api/orgs/${t.org.id}/events?limit=2`, t.staff.token);
    expect(p1.status).toBe(200);
    expect(p1.body.items.map((e: any) => e.title)).toEqual(['e0', 'e1']);
    expect(p1.body.next_cursor).toBeTruthy();
    const p2 = await req('GET', `/api/orgs/${t.org.id}/events?limit=2&cursor=${encodeURIComponent(p1.body.next_cursor)}`, t.owner.token);
    expect(p2.body.items.map((e: any) => e.title)).toEqual(['e2']);
    expect(p2.body.next_cursor).toBeNull();
    isErr(await req('GET', `/api/orgs/${t.org.id}/events`, t.outsider.token), 404, 'not_found');
    isErr(await req('GET', `/api/orgs/${t.org.id}/events?limit=0`, t.owner.token), 400, 'validation_error');
    isErr(await req('GET', `/api/orgs/${t.org.id}/events`), 401, 'unauthenticated');
  });
  it('list is org scoped', async () => {
    const a = await mkTeam(srv.baseUrl);
    const b = await mkTeam(srv.baseUrl);
    await mkEvent(srv.baseUrl, b.owner.token, b.org.id);
    const res = await req('GET', `/api/orgs/${a.org.id}/events`, a.owner.token);
    expect(res.body.items).toEqual([]);
  });
  it('detail: event + ticket_types; 404 cross-tenant and unknown', async () => {
    const t = await mkTeam(srv.baseUrl);
    const other = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    await mkTicketType(srv.baseUrl, t.owner.token, t.org.id, event.id);
    const res = await req('GET', `/api/orgs/${t.org.id}/events/${event.id}`, t.staff.token);
    expect(res.status).toBe(200);
    expect(res.body.event.id).toBe(event.id);
    expect(res.body.ticket_types).toHaveLength(1);
    expect(Object.keys(res.body.ticket_types[0]).sort()).toEqual(TT_KEYS);
    isErr(await req('GET', `/api/orgs/${t.org.id}/events/${event.id}`, t.outsider.token), 404, 'not_found');
    isErr(await req('GET', `/api/orgs/${other.org.id}/events/${event.id}`, other.owner.token), 404, 'not_found');
    isErr(await req('GET', `/api/orgs/${t.org.id}/events/${newId('evt')}`, t.owner.token), 404, 'not_found');
    isErr(await req('GET', `/api/orgs/${t.org.id}/events/zzz`, t.owner.token), 404, 'not_found');
  });
});

describe('events: patch (R44, R47)', () => {
  it('changes only sent fields, bumps updated_at', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const res = await req('PATCH', `/api/orgs/${t.org.id}/events/${event.id}`, t.staff.token, { title: 'New' });
    expect(res.status).toBe(200);
    expect(res.body.event.title).toBe('New');
    expect(res.body.event.description).toBe('desc');
    expect(res.body.event.starts_at).toBe(event.starts_at);
    expect(new Date(res.body.event.updated_at) >= new Date(event.updated_at)).toBe(true);
    const empty = await req('PATCH', `/api/orgs/${t.org.id}/events/${event.id}`, t.owner.token, {});
    expect(empty.status).toBe(200);
  });
  it('re-validates against the stored other value and the timezone', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const p = (b: unknown) => req('PATCH', `/api/orgs/${t.org.id}/events/${event.id}`, t.owner.token, b);
    isErr(await p({ ends_at_local: '2027-06-10T09:00' }), 400, 'validation_error');
    isErr(await p({ starts_at_local: '2027-06-10T13:00' }), 400, 'validation_error');
    isErr(await p({ timezone: 'Nope/Zone' }), 400, 'validation_error');
    isErr(await p({ title: '' }), 400, 'validation_error');
    isErr(await p({ starts_at_local: '2027-03-14T02:30', ends_at_local: '2027-03-14T05:00' }), 400, 'invalid_local_time');
    const tz = await p({ timezone: 'Europe/London' });
    expect(tz.status).toBe(200);
    expect(tz.body.event.starts_at).toBe('2027-06-10T09:00:00.000Z');
    expect(tz.body.event.starts_at_local).toBe('2027-06-10T10:00');
  });
  it('404 non-member / unknown, before 400', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    isErr(await req('PATCH', `/api/orgs/${t.org.id}/events/${event.id}`, t.outsider.token, { title: '' }), 404, 'not_found');
    isErr(await req('PATCH', `/api/orgs/${t.org.id}/events/${newId('evt')}`, t.owner.token, {}), 404, 'not_found');
    isErr(await req('PATCH', `/api/orgs/${t.org.id}/events/${event.id}`, undefined, {}), 401, 'unauthenticated');
  });
  it('409 event_cancelled for patch, publish, ticket type add/edit (R47)', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const { tt } = await mkTicketType(srv.baseUrl, t.owner.token, t.org.id, event.id);
    await pool.query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [event.id]); // cancel route lands in J13
    const base = `/api/orgs/${t.org.id}/events/${event.id}`;
    isErr(await req('PATCH', base, t.owner.token, { title: 'x' }), 409, 'event_cancelled');
    isErr(await req('POST', `${base}/publish`, t.owner.token), 409, 'event_cancelled');
    isErr(await req('POST', `${base}/ticket-types`, t.owner.token, ttBody()), 409, 'event_cancelled');
    isErr(await req('PATCH', `${base}/ticket-types/${tt.id}`, t.owner.token, { name: 'x' }), 409, 'event_cancelled');
    // 400 still wins over 409
    isErr(await req('PATCH', base, t.owner.token, { title: '' }), 400, 'validation_error');
  });
});

describe('events: publish (R45)', () => {
  it('no ticket types -> 409; then 200; again 200 unchanged', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const url = `/api/orgs/${t.org.id}/events/${event.id}/publish`;
    isErr(await req('POST', url, t.owner.token), 409, 'no_ticket_types');
    await mkTicketType(srv.baseUrl, t.owner.token, t.org.id, event.id);
    const ok = await req('POST', url, t.staff.token);
    expect(ok.status).toBe(200);
    expect(ok.body.event.status).toBe('published');
    const again = await req('POST', url, t.owner.token);
    expect(again.status).toBe(200);
    expect(again.body.event).toEqual(ok.body.event);
    isErr(await req('POST', url, t.outsider.token), 404, 'not_found');
    isErr(await req('POST', url), 401, 'unauthenticated');
  });
});

describe('ticket types (R48, R49, R57-R60)', () => {
  it('create 201 exact shape, defaults', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const { res, tt } = await mkTicketType(srv.baseUrl, t.staff.token, t.org.id, event.id, { price_cents: 0 });
    expect(res.status).toBe(201);
    expect(Object.keys(tt).sort()).toEqual(TT_KEYS);
    expect(tt).toMatchObject({ event_id: event.id, price_cents: 0, quantity: 100, max_per_order: 10, remaining: 100, sales_start: null, sales_end: null });
    expect(tt.id).toMatch(/^tt_[A-Za-z0-9_-]{22}$/);
  });
  it('sales times stored as UTC', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const { tt } = await mkTicketType(srv.baseUrl, t.owner.token, t.org.id, event.id, { sales_start: '2027-01-01T00:00:00+02:00', sales_end: '2027-02-01T00:00:00Z' });
    expect(tt.sales_start).toBe('2026-12-31T22:00:00.000Z');
    expect(tt.sales_end).toBe('2027-02-01T00:00:00.000Z');
  });
  it('400 on bad values and bounds', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const url = `/api/orgs/${t.org.id}/events/${event.id}/ticket-types`;
    const bad: any[] = [
      {}, 'x', ttBody({ name: '' }), ttBody({ name: 'x'.repeat(201) }), ttBody({ price_cents: -1 }), ttBody({ price_cents: 100000001 }),
      ttBody({ price_cents: 1.5 }), ttBody({ price_cents: '5' }), ttBody({ price_cents: 9007199254740993 }), ttBody({ quantity: 0 }),
      ttBody({ quantity: 1000001 }), ttBody({ quantity: 1.1 }), ttBody({ max_per_order: 0 }), ttBody({ max_per_order: 1001 }),
      ttBody({ sales_start: '2027-01-01T00:00:00' }), ttBody({ sales_start: 'nope' }), ttBody({ sales_start: 5 }),
      ttBody({ sales_start: '2027-02-01T00:00:00Z', sales_end: '2027-01-01T00:00:00Z' }),
      ttBody({ sales_start: '2027-02-01T00:00:00Z', sales_end: '2027-02-01T00:00:00Z' }),
    ];
    for (const b of bad) isErr(await req('POST', url, t.owner.token, b), 400, 'validation_error');
    for (const ok of [{ price_cents: 100000000 }, { quantity: 1000000 }, { max_per_order: 1000 }, { quantity: 1, max_per_order: 1 }]) {
      expect((await req('POST', url, t.owner.token, ttBody(ok))).status).toBe(201);
    }
  });
  it('404 / 401 for non-member, unknown event, cross-org event', async () => {
    const t = await mkTeam(srv.baseUrl);
    const o = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    isErr(await req('POST', `/api/orgs/${t.org.id}/events/${event.id}/ticket-types`, t.outsider.token, {}), 404, 'not_found');
    isErr(await req('POST', `/api/orgs/${o.org.id}/events/${event.id}/ticket-types`, o.owner.token, ttBody()), 404, 'not_found');
    isErr(await req('POST', `/api/orgs/${t.org.id}/events/${newId('evt')}/ticket-types`, t.owner.token, ttBody()), 404, 'not_found');
    isErr(await req('POST', `/api/orgs/${t.org.id}/events/${event.id}/ticket-types`, undefined, ttBody()), 401, 'unauthenticated');
  });
  it('patch: partial, window re-checked against stored value, 404 for another event\'s tt', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const { event: ev2 } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const { tt } = await mkTicketType(srv.baseUrl, t.owner.token, t.org.id, event.id, { sales_end: '2027-02-01T00:00:00Z' });
    const url = `/api/orgs/${t.org.id}/events/${event.id}/ticket-types/${tt.id}`;
    const ok = await req('PATCH', url, t.staff.token, { name: 'VIP', price_cents: 9900 });
    expect(ok.status).toBe(200);
    expect(ok.body.ticket_type).toMatchObject({ name: 'VIP', price_cents: 9900, quantity: 100, sales_end: '2027-02-01T00:00:00.000Z' });
    isErr(await req('PATCH', url, t.owner.token, { sales_start: '2027-03-01T00:00:00Z' }), 400, 'validation_error');
    isErr(await req('PATCH', url, t.owner.token, { quantity: 0 }), 400, 'validation_error');
    const clear = await req('PATCH', url, t.owner.token, { sales_end: null });
    expect(clear.body.ticket_type.sales_end).toBeNull();
    isErr(await req('PATCH', `/api/orgs/${t.org.id}/events/${ev2.id}/ticket-types/${tt.id}`, t.owner.token, {}), 404, 'not_found');
    isErr(await req('PATCH', `/api/orgs/${t.org.id}/events/${event.id}/ticket-types/${newId('tt')}`, t.owner.token, {}), 404, 'not_found');
    isErr(await req('PATCH', url, t.outsider.token, {}), 404, 'not_found');
  });
  it('quantity_below_sold counts sold and unexpired pending holds (R59, R60)', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    const { tt } = await mkTicketType(srv.baseUrl, t.owner.token, t.org.id, event.id, { quantity: 10 });
    const buyer = await mkUser(srv.baseUrl);
    // Orders arrive in J5; seed rows that keep the invariants (sold_qty counts paid units, pending is a hold).
    await pool.query(`UPDATE ticket_types SET sold_qty = 3 WHERE id = $1`, [tt.id]);
    const live = newId('ord');
    const stale = newId('ord');
    for (const [id, exp] of [[live, '1 hour'], [stale, '-1 hour']]) {
      await pool.query(
        `INSERT INTO orders (id, user_id, event_id, org_id, status, total_cents, expires_at) VALUES ($1, $2, $3, $4, 'pending', 0, now() + $5::interval)`,
        [id, buyer.user.id, event.id, t.org.id, exp],
      );
      await pool.query(`INSERT INTO order_items (order_id, ticket_type_id, quantity, unit_price_cents) VALUES ($1, $2, 2, 0)`, [id, tt.id]);
    }
    const url = `/api/orgs/${t.org.id}/events/${event.id}/ticket-types/${tt.id}`;
    const detail = await req('GET', `/api/orgs/${t.org.id}/events/${event.id}`, t.owner.token);
    expect(detail.body.ticket_types[0].remaining).toBe(5); // 10 - 3 sold - 2 live hold (expired hold ignored)
    isErr(await req('PATCH', url, t.owner.token, { quantity: 4 }), 409, 'quantity_below_sold');
    expect((await req('PATCH', url, t.owner.token, { quantity: 5 })).body.ticket_type.remaining).toBe(0);
    expect((await req('PATCH', url, t.owner.token, { quantity: 50 })).body.ticket_type.remaining).toBe(45);
  });
});

describe('public events (R50, R51)', () => {
  it('lists published only, ignores Authorization, org filter, unknown slug empty', async () => {
    const t = await mkTeam(srv.baseUrl);
    const pub = await mkPublished(srv.baseUrl, t.owner.token, t.org.id, { title: 'Pub' });
    await mkEvent(srv.baseUrl, t.owner.token, t.org.id, { title: 'Draft' });
    const other = await mkTeam(srv.baseUrl);
    await mkPublished(srv.baseUrl, other.owner.token, other.org.id, { title: 'Other' });
    const slug = (await req('GET', `/api/orgs/${t.org.id}`, t.owner.token)).body.org.slug;
    const r = await request(srv.baseUrl, 'GET', `/api/events?org=${slug}`, { headers: { authorization: 'Bearer garbage' } });
    expect(r.status).toBe(200);
    expect(r.body.items.map((e: any) => e.title)).toEqual(['Pub']);
    expect(r.body.next_cursor).toBeNull();
    const unknown = await req('GET', '/api/events?org=no-such-org-zzz');
    expect(unknown.status).toBe(200);
    expect(unknown.body.items).toEqual([]);
    const all = await req('GET', '/api/events?limit=100');
    expect(all.body.items.every((e: any) => e.status === 'published')).toBe(true);
    expect(all.body.items.some((e: any) => e.id === pub.event.id)).toBe(true);
    isErr(await req('GET', '/api/events?limit=0'), 400, 'validation_error');
    isErr(await req('GET', '/api/events?cursor=abc'), 400, 'validation_error');
    isErr(await req('GET', '/api/events?org=a&org=b'), 400, 'validation_error');
  });
  it('pagination cursor is bound to the org filter', async () => {
    const t = await mkTeam(srv.baseUrl);
    for (let i = 0; i < 3; i++) await mkPublished(srv.baseUrl, t.owner.token, t.org.id, { title: `p${i}` });
    const slug = (await req('GET', `/api/orgs/${t.org.id}`, t.owner.token)).body.org.slug;
    const p1 = await req('GET', `/api/events?org=${slug}&limit=2`);
    expect(p1.body.items).toHaveLength(2);
    const p2 = await req('GET', `/api/events?org=${slug}&limit=2&cursor=${encodeURIComponent(p1.body.next_cursor)}`);
    expect(p2.body.items.map((e: any) => e.title)).toEqual(['p2']);
    isErr(await req('GET', `/api/events?limit=2&cursor=${encodeURIComponent(p1.body.next_cursor)}`), 400, 'validation_error');
  });
  it('detail: published only; draft / cancelled / unknown -> 404', async () => {
    const t = await mkTeam(srv.baseUrl);
    const { event, tt } = await mkPublished(srv.baseUrl, t.owner.token, t.org.id);
    const ok = await req('GET', `/api/events/${event.id}`);
    expect(ok.status).toBe(200);
    expect(ok.body.event.id).toBe(event.id);
    expect(ok.body.ticket_types[0].id).toBe(tt.id);
    expect(ok.body.ticket_types[0].remaining).toBe(100);
    const { event: draft } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
    isErr(await req('GET', `/api/events/${draft.id}`), 404, 'not_found');
    isErr(await req('GET', `/api/events/${newId('evt')}`), 404, 'not_found');
    isErr(await req('GET', `/api/events/nope`), 404, 'not_found');
    await pool.query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [event.id]);
    isErr(await req('GET', `/api/events/${event.id}`), 404, 'not_found');
    const list = await req('GET', '/api/events?limit=100');
    expect(list.body.items.some((e: any) => e.id === event.id)).toBe(false);
  });
});
