// J23 promo codes: X87-X91, X101, guard proofs I33/I34, crossed locks, lock-timeout 503 (M8). All seeded through the API.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, addMember } from './helpers/orgs.js';
import { mkSale, key } from './helpers/orders-create.js';
import { mkWorld, addTeamMember } from './helpers/teams.js';
import { mkEvent, mkTicketType } from './helpers/events.js';
import { cancelEvent } from './helpers/event-cancel.js';
import { refund } from './helpers/refunds-ledger.js';
import { OK_CARD } from './helpers/pay-cancel-expiry.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const B = () => srv.baseUrl;
type Sale = Awaited<ReturnType<typeof mkSale>>;
const base = (s: Sale) => `/api/orgs/${s.org.id}/events/${s.event.id}/promo-codes`;
let n = 0;
const code = (p = 'PRM') => `${p}-${Date.now().toString(36)}${n++}`.toUpperCase();
const mkPromo = (s: Sale, over: Record<string, unknown> = {}, token = s.owner.token) =>
  request(B(), 'POST', base(s), { token, body: { code: code(), discount_type: 'percent', discount_value: 10, ...over } });
const order = (s: Sale, token: string | undefined, promo: unknown, ttIdx = 0, qty = 1, idem: string | null = key()) =>
  request(B(), 'POST', `/api/events/${s.event.id}/orders`, {
    token,
    headers: idem === null ? {} : { 'idempotency-key': idem },
    body: { items: [{ ticket_type_id: s.types[ttIdx].id, quantity: qty }], ...(promo === undefined ? {} : { promo_code: promo }) },
  });
const err = (r: { status: number; body: any }, st: number, c: string) => expect([r.status, r.body?.error?.code]).toEqual([st, c]);
const getPromo = async (s: Sale, id: string) => (await request(B(), 'GET', base(s), { token: s.owner.token })).body.items.find((p: any) => p.id === id);

describe('promo CRUD (X91)', () => {
  it('create returns shape, upper-cases code, 409 promo_code_taken on case variant', async () => {
    const s = await mkSale(B(), [{ price_cents: 1000 }]);
    const c = code('Mix');
    const r = await mkPromo(s, { code: c.toLowerCase() });
    expect(r.status).toBe(201);
    expect(r.body.promo_code).toMatchObject({ code: c.toUpperCase(), discount_type: 'percent', discount_value: 10, max_redemptions: null, redemptions: 0, ticket_type_ids: [], starts_at: null, ends_at: null, active: true });
    expect(typeof r.body.promo_code.id).toBe('string');
    err(await mkPromo(s, { code: c.toUpperCase() }), 409, 'promo_code_taken');
  });
  it('code length / charset boundaries', async () => {
    const s = await mkSale(B(), [{}]);
    expect((await mkPromo(s, { code: 'ab1' })).status).toBe(400);
    expect((await mkPromo(s, { code: `a${Date.now() % 1000}b`.padEnd(4, 'z').slice(0, 4) })).status).toBe(201);
    expect((await mkPromo(s, { code: 'A'.repeat(32) })).status).toBe(201);
    expect((await mkPromo(s, { code: 'A'.repeat(33) })).status).toBe(400);
    expect((await mkPromo(s, { code: 'AB_CD' })).status).toBe(400);
    expect((await mkPromo(s, { code: 'AB-CD' })).status).toBe(201);
  });
  it('value boundaries: percent 0/1/100/101, amount 0/1/2^53-1/2^53', async () => {
    const s = await mkSale(B(), [{}]);
    for (const [t, v, ok] of [['percent', 0, false], ['percent', 1, true], ['percent', 100, true], ['percent', 101, false], ['amount', 0, false], ['amount', 1, true], ['amount', Number.MAX_SAFE_INTEGER, true], ['amount', 2 ** 53, false]] as const) {
      const r = await mkPromo(s, { discount_type: t, discount_value: v });
      expect([t, v, r.status]).toEqual([t, v, ok ? 201 : 400]);
      if (!ok) expect(r.body.error.code).toBe('validation_error');
    }
    err(await mkPromo(s, { discount_type: 'flat' }), 400, 'validation_error');
    err(await mkPromo(s, { max_redemptions: 0 }), 400, 'validation_error');
    expect((await mkPromo(s, { max_redemptions: 1 })).status).toBe(201);
  });
  it('window: ends = starts 400, ends after starts ok, one-sided ok; foreign ticket type 400', async () => {
    const s = await mkSale(B(), [{}]);
    const t = '2031-01-01T00:00:00Z';
    err(await mkPromo(s, { starts_at: t, ends_at: t }), 400, 'validation_error');
    expect((await mkPromo(s, { starts_at: t, ends_at: '2031-01-02T00:00:00Z' })).status).toBe(201);
    expect((await mkPromo(s, { ends_at: t })).status).toBe(201);
    expect((await mkPromo(s, { starts_at: t })).status).toBe(201);
    err(await mkPromo(s, { starts_at: 'nope' }), 400, 'validation_error');
    const other = await mkSale(B(), [{}]);
    err(await mkPromo(s, { ticket_type_ids: [other.types[0].id] }), 400, 'validation_error');
    expect((await mkPromo(s, { ticket_type_ids: [s.types[0].id] })).body.promo_code.ticket_type_ids).toEqual([s.types[0].id]);
  });
  it('PATCH editable fields, non-editable / empty 400, unknown ignored, lower below used 409, DELETE 404', async () => {
    const s = await mkSale(B(), [{}]);
    const p = (await mkPromo(s, { max_redemptions: 3 })).body.promo_code;
    const url = `${base(s)}/${p.id}`;
    const patch = (b: unknown, t = s.owner.token) => request(B(), 'PATCH', url, { token: t, body: b });
    const r = await patch({ max_redemptions: 5, active: false, ends_at: '2040-01-01T00:00:00Z', bogus: 1 });
    expect(r.status).toBe(200);
    expect(r.body.promo_code).toMatchObject({ max_redemptions: 5, active: false, ends_at: '2040-01-01T00:00:00.000Z' });
    expect((await patch({ max_redemptions: null, ends_at: null })).body.promo_code).toMatchObject({ max_redemptions: null, ends_at: null });
    for (const f of [{ code: 'ZZZZ' }, { discount_value: 5 }, { discount_type: 'amount' }, { ticket_type_ids: [] }, { starts_at: null }, {}, { bogus: 1 }]) err(await patch(f), 400, 'validation_error');
    err(await patch({ ends_at: '2000-01-01T00:00:00Z', max_redemptions: 'x' }), 400, 'validation_error');
    await patch({ active: true, max_redemptions: 2 });
    expect((await order(s, s.buyer.token, p.code)).status).toBe(201);
    expect((await order(s, (await mkUser(B())).token, p.code)).status).toBe(201);
    err(await patch({ max_redemptions: 1 }), 409, 'max_redemptions_below_used');
    expect((await patch({ max_redemptions: 2 })).status).toBe(200);
    expect((await request(B(), 'DELETE', url, { token: s.owner.token })).status).toBe(404);
    expect((await request(B(), 'PATCH', `${base(s)}/prm_unknown`, { token: s.owner.token, body: { active: false } })).status).toBe(404);
  });
  it('list is paginated (limit, cursor) and cancelled event: POST/PATCH 409 event_cancelled, GET ok', async () => {
    const s = await mkSale(B(), [{}]);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await mkPromo(s)).body.promo_code.id);
    const p1 = await request(B(), 'GET', `${base(s)}?limit=2`, { token: s.owner.token });
    expect(p1.body.items.map((x: any) => x.id)).toEqual(ids.slice(0, 2));
    expect(p1.body.next_cursor).toBeTruthy();
    const p2 = await request(B(), 'GET', `${base(s)}?limit=2&cursor=${p1.body.next_cursor}`, { token: s.owner.token });
    expect(p2.body.items.map((x: any) => x.id)).toEqual(ids.slice(2));
    expect(p2.body.next_cursor).toBeNull();
    expect((await cancelEvent(B(), s.owner.token, s.org.id, s.event.id)).status).toBe(200);
    err(await mkPromo(s), 409, 'event_cancelled');
    err(await request(B(), 'PATCH', `${base(s)}/${ids[0]}`, { token: s.owner.token, body: { active: false } }), 409, 'event_cancelled');
    expect((await request(B(), 'GET', base(s), { token: s.owner.token })).status).toBe(200);
    err(await order(s, s.buyer.token, 'ANYC'), 404, 'not_found');
  });
});

describe('using a code', () => {
  it('percent discount floor, amount capped at price, discount only on eligible lines, fee and tax on all', async () => {
    const s = await mkSale(B(), [{ price_cents: 999, fee_cents: 50 }, { price_cents: 500, fee_cents: 0 }]);
    const p = (await mkPromo(s, { discount_value: 15, ticket_type_ids: [s.types[0].id] })).body.promo_code;
    const r = await request(B(), 'POST', `/api/events/${s.event.id}/orders`, {
      token: s.buyer.token, headers: { 'idempotency-key': key() },
      body: { items: [{ ticket_type_id: s.types[0].id, quantity: 2 }, { ticket_type_id: s.types[1].id, quantity: 1 }], promo_code: ` ${p.code.toLowerCase()} ` },
    });
    expect(r.status).toBe(201);
    expect(r.body.order).toMatchObject({ subtotal_cents: 2498, discount_cents: 2 * Math.floor((999 * 15) / 100), fees_cents: 100 });
    expect(r.body.order.total_cents).toBe(2498 - r.body.order.discount_cents + 100 + r.body.order.tax_cents);
    const a = (await mkPromo(s, { discount_type: 'amount', discount_value: 2 ** 40, ticket_type_ids: [s.types[1].id] })).body.promo_code;
    const free = await order(s, (await mkUser(B())).token, a.code, 1, 1);
    expect(free.status).toBe(201);
    expect(free.body.order.total_cents).toBe(0);
    expect(free.body.order.status).toBe('paid');
  });
  it('invalid_promo_code for unknown, inactive, window, ineligible, bad format; non-string 400 validation_error; null = absent', async () => {
    const s = await mkSale(B(), [{}, {}]);
    const u = (t = s.buyer.token) => t;
    err(await order(s, u(), 'NOSUCH1'), 400, 'invalid_promo_code');
    const off = (await mkPromo(s, { active: false })).body.promo_code;
    err(await order(s, u(), off.code), 400, 'invalid_promo_code');
    const fut = (await mkPromo(s, { starts_at: '2099-01-01T00:00:00Z' })).body.promo_code;
    err(await order(s, u(), fut.code), 400, 'invalid_promo_code');
    const past = (await mkPromo(s, { ends_at: '2001-01-01T00:00:00Z' })).body.promo_code;
    err(await order(s, u(), past.code), 400, 'invalid_promo_code');
    const only1 = (await mkPromo(s, { ticket_type_ids: [s.types[1].id] })).body.promo_code;
    err(await order(s, u(), only1.code, 0), 400, 'invalid_promo_code');
    for (const bad of ['abc', 'AB_CD', '', '   ', 'A'.repeat(33)]) err(await order(s, u(), bad), 400, 'invalid_promo_code');
    for (const bad of [5, true, {}, []]) err(await order(s, u(), bad), 400, 'validation_error');
    expect((await order(s, u(), null)).status).toBe(201);
    err(await order(s, undefined, 'NOSUCH1'), 401, 'unauthenticated');
  });
  it('check order: invalid_promo_code before sales_closed before already_used before exhausted before sold_out', async () => {
    const s = await mkSale(B(), [{ quantity: 1, price_cents: 100 }]);
    const p = (await mkPromo(s, { max_redemptions: 1 })).body.promo_code;
    const b2 = await mkUser(B());
    expect((await order(s, s.buyer.token, p.code)).status).toBe(201);
    err(await order(s, s.buyer.token, p.code), 409, 'promo_code_already_used'); // D73: before exhausted
    err(await order(s, b2.token, p.code), 409, 'promo_code_exhausted'); // exhausted before sold_out
    err(await order(s, b2.token, 'NOSUCH1'), 400, 'invalid_promo_code'); // before sold_out
    err(await order(s, b2.token, undefined), 409, 'sold_out');
  });
  it('X87 50 parallel orders, max 5 -> 5 x 201 rest 409 exhausted, redemptions = 5', async () => {
    const s = await mkSale(B(), [{ quantity: 100 }]);
    const p = (await mkPromo(s, { max_redemptions: 5 })).body.promo_code;
    const us = await Promise.all(Array.from({ length: 50 }, () => mkUser(B())));
    const rs = await Promise.all(us.map((u) => order(s, u.token, p.code)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(5);
    expect(rs.filter((r) => r.status === 409 && r.body.error.code === 'promo_code_exhausted')).toHaveLength(45);
    expect((await getPromo(s, p.id)).redemptions).toBe(5);
  });
  it('X88 20 parallel same-user same-code (different keys) -> 1 x 201, rest already_used; cap 1 same user twice -> already_used', async () => {
    const s = await mkSale(B(), [{ quantity: 100 }]);
    const p = (await mkPromo(s)).body.promo_code;
    const rs = await Promise.all(Array.from({ length: 20 }, () => order(s, s.buyer.token, p.code)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409 && r.body.error.code === 'promo_code_already_used')).toHaveLength(19);
    expect((await getPromo(s, p.id)).redemptions).toBe(1);
    const q = (await mkPromo(s, { max_redemptions: 1 })).body.promo_code;
    const u = await mkUser(B());
    expect((await order(s, u.token, q.code)).status).toBe(201);
    err(await order(s, u.token, q.code), 409, 'promo_code_already_used');
  });
  it('X89 expiry and cancel release (sweeper off, lazy), reuse ok; pay and refund keep; event cancel releases pending only', async () => {
    const s = await mkSale(B(), [{ quantity: 50, price_cents: 1000 }, { quantity: 50, price_cents: 1000 }]);
    const p = (await mkPromo(s, { max_redemptions: 2 })).body.promo_code;
    const a = await order(s, s.buyer.token, p.code, 0);
    expect(a.status).toBe(201);
    expect((await getPromo(s, p.id)).redemptions).toBe(1);
    await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [a.body.order.id]);
    expect((await getPromo(s, p.id)).redemptions).toBe(0); // effective count, sweeper off
    const again = await order(s, s.buyer.token, p.code, 1); // other ticket type, same user: lazy release
    expect(again.status).toBe(201);
    expect((await pool.query(`SELECT released_at FROM promo_redemptions WHERE order_id = $1`, [a.body.order.id])).rows[0].released_at).not.toBeNull(); // released under the promo lock before the sweeper flips the order
    expect((await pool.query(`SELECT redemptions FROM promo_codes WHERE id = $1`, [p.id])).rows[0].redemptions).toBe(1);
    const u2 = await mkUser(B());
    const b = await order(s, u2.token, p.code);
    expect(b.status).toBe(201);
    const cx = await request(B(), 'POST', `/api/orders/${b.body.order.id}/cancel`, { token: u2.token });
    expect(cx.status).toBe(200);
    expect((await getPromo(s, p.id)).redemptions).toBe(1);
    expect((await order(s, u2.token, p.code)).status).toBe(201); // reuse after cancel
    // paid keeps, refund keeps
    const pd = await request(B(), 'POST', `/api/orders/${again.body.order.id}/pay`, { token: s.buyer.token, body: { card_number: OK_CARD } });
    expect(pd.status).toBe(200);
    const rf = await refund(B(), s.owner.token, s.org.id, again.body.order.id, [pd.body.tickets[0].id]);
    expect(rf.status).toBe(201);
    expect((await getPromo(s, p.id)).redemptions).toBe(2);
    err(await order(s, s.buyer.token, p.code), 409, 'promo_code_already_used'); // D62
    // event cancel: pending released, paid (refunded) kept
    expect((await cancelEvent(B(), s.owner.token, s.org.id, s.event.id)).status).toBe(200);
    const row = (await pool.query(`SELECT redemptions FROM promo_codes WHERE id = $1`, [p.id])).rows[0];
    expect(row.redemptions).toBe(1);
    const live = await pool.query(`SELECT count(*)::int AS n FROM promo_redemptions WHERE promo_id = $1 AND released_at IS NULL`, [p.id]);
    expect(live.rows[0].n).toBe(1);
  });
  it('X90 replay: same body, +1 redemption only, wins after deactivation / exhaustion; code changes conflict; case-insensitive', async () => {
    const s = await mkSale(B(), [{ quantity: 50 }]);
    const p = (await mkPromo(s, { max_redemptions: 1 })).body.promo_code;
    const k = key();
    const a = await order(s, s.buyer.token, p.code.toLowerCase(), 0, 1, k);
    expect(a.status).toBe(201);
    expect((await request(B(), 'PATCH', `${base(s)}/${p.id}`, { token: s.owner.token, body: { active: false } })).status).toBe(200);
    const r = await order(s, s.buyer.token, p.code, 0, 1, k);
    expect(r.status).toBe(201);
    expect(r.body).toEqual(a.body);
    expect((await getPromo(s, p.id)).redemptions).toBe(1);
    const q = (await mkPromo(s)).body.promo_code;
    err(await order(s, s.buyer.token, q.code, 0, 1, k), 409, 'idempotency_conflict');
    err(await order(s, s.buyer.token, undefined, 0, 1, k), 409, 'idempotency_conflict');
    const k2 = key();
    expect((await order(s, s.buyer.token, undefined, 0, 1, k2)).status).toBe(201);
    err(await order(s, s.buyer.token, q.code, 0, 1, k2), 409, 'idempotency_conflict');
  });
});

describe('I33 / I34 guards and locks', () => {
  it('I33 guard: promo_cap_ck refuses redemptions > max (backstop), conditional UPDATE is the primary guard', async () => {
    const s = await mkSale(B(), [{}]);
    const p = (await mkPromo(s, { max_redemptions: 1 })).body.promo_code;
    expect((await order(s, s.buyer.token, p.code)).status).toBe(201);
    await expect(pool.query(`UPDATE promo_codes SET redemptions = redemptions + 1 WHERE id = $1`, [p.id])).rejects.toMatchObject({ constraint: 'promo_cap_ck' });
    const src = (await import('node:fs')).readFileSync('api/src/promo/redeem.ts', 'utf8');
    expect(src).toMatch(/redemptions < max_redemptions|redemptions < p\.max_redemptions/);
  });
  it('I34 guard: partial unique index refuses a second live redemption of (promo,user)', async () => {
    const s = await mkSale(B(), [{ quantity: 10 }]);
    const p = (await mkPromo(s)).body.promo_code;
    expect((await order(s, s.buyer.token, p.code)).status).toBe(201);
    const idx = await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'promo_redemptions_live_user'`);
    expect(idx.rows[0].indexdef).toMatch(/UNIQUE.*\(promo_id, user_id\).*released_at IS NULL/s);
    const row = (await pool.query(`SELECT promo_id, user_id FROM promo_redemptions WHERE promo_id = $1`, [p.id])).rows[0];
    const o2 = await request(B(), 'POST', `/api/events/${s.event.id}/orders`, { token: s.buyer.token, headers: { 'idempotency-key': key() }, body: { items: [{ ticket_type_id: s.types[0].id, quantity: 1 }] } });
    expect(o2.status).toBe(201);
    await expect(pool.query(`INSERT INTO promo_redemptions (id, promo_id, order_id, user_id) VALUES ('prd_x' || md5(random()::text), $1, $2, $3)`, [row.promo_id, o2.body.order.id, row.user_id])).rejects.toMatchObject({ constraint: 'promo_redemptions_live_user' });
  });
  it('two promos x two ticket types crossed, parallel create + expire + cancel: 0 x 5xx, counts equal live rows', async () => {
    const s = await mkSale(B(), [{ quantity: 200 }, { quantity: 200 }]);
    const ps = [(await mkPromo(s, { max_redemptions: 8 })).body.promo_code, (await mkPromo(s, { max_redemptions: 8 })).body.promo_code];
    const us = await Promise.all(Array.from({ length: 40 }, () => mkUser(B())));
    const seed = await Promise.all(us.slice(0, 10).map((u, i) => order(s, u.token, ps[i % 2].code, i % 2)));
    for (const [i, r] of seed.entries()) if (i % 2 === 0) await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [r.body.order.id]);
    const cancels = seed.filter((_, i) => i % 2 === 1).map((r, i) => request(B(), 'POST', `/api/orders/${r.body.order.id}/cancel`, { token: us[i * 2 + 1].token }));
    const creates = us.slice(10).map((u, i) => order(s, u.token, ps[(i + 1) % 2].code, i % 2, 1 + (i % 2)));
    const all = await Promise.all([...cancels, ...creates]);
    expect(all.filter((r) => r.status >= 500)).toEqual([]);
    for (const p of ps) {
      const c = (await pool.query(`SELECT redemptions FROM promo_codes WHERE id = $1`, [p.id])).rows[0].redemptions;
      const live = (await pool.query(`SELECT count(*)::int AS n FROM promo_redemptions WHERE promo_id = $1 AND released_at IS NULL`, [p.id])).rows[0].n;
      expect(c).toBe(live);
      expect(c).toBeLessThanOrEqual(8);
    }
  });
  it('M8 lock timeout: a held promo row lock answers 503 service_unavailable, not 500', async () => {
    const s = await mkSale(B(), [{}]);
    const p = (await mkPromo(s)).body.promo_code;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT id FROM promo_codes WHERE id = $1 FOR UPDATE`, [p.id]);
      const r = await order(s, s.buyer.token, p.code);
      expect([r.status, r.body.error.code]).toEqual([503, 'service_unavailable']);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    expect((await order(s, s.buyer.token, p.code)).status).toBe(201);
  }, 20000);
});

describe('X101 role matrix (no 403 cell)', () => {
  it('owner and covered staff can use all three routes; uncovered staff, outsider, other org 404; anonymous 401', async () => {
    const w = await mkWorld(B());
    const o = w.owner.token;
    const staff = (await mkUser(B()));
    expect((await addMember(B(), o, w.org.id, staff.email, 'staff')).status).toBe(201);
    const covered = await mkUser(B());
    expect((await addMember(B(), o, w.org.id, covered.email, 'staff')).status).toBe(201);
    expect((await addTeamMember(w.api, o, w.org.id, w.TM.id, covered.user.id, 'member')).status).toBe(201);
    const blocked = await mkUser(B());
    expect((await addMember(B(), o, w.org.id, blocked.email, 'staff')).status).toBe(201);
    expect((await addTeamMember(w.api, o, w.org.id, w.TMJ.id, blocked.user.id, 'member')).status).toBe(201);
    const { event } = await mkEvent(B(), o, w.org.id, { team_id: w.TM.id });
    await mkTicketType(B(), o, w.org.id, event.id, {});
    const url = `/api/orgs/${w.org.id}/events/${event.id}/promo-codes`;
    const body = { code: code(), discount_type: 'percent', discount_value: 5 };
    const mk = await request(B(), 'POST', url, { token: o, body });
    expect(mk.status).toBe(201);
    const pid = mk.body.promo_code.id;
    expect((await request(B(), 'POST', url, { token: covered.token, body: { ...body, code: code() } })).status).toBe(201);
    expect((await request(B(), 'GET', url, { token: covered.token })).status).toBe(200);
    expect((await request(B(), 'PATCH', `${url}/${pid}`, { token: covered.token, body: { active: false } })).status).toBe(200);
    for (const t of [blocked.token, (await mkUser(B())).token]) {
      for (const [m, u, b] of [['POST', url, { ...body, code: code() }], ['GET', url, undefined], ['PATCH', `${url}/${pid}`, { active: true }]] as const) {
        const r = await request(B(), m, u, { token: t, body: b });
        err(r, 404, 'not_found');
      }
    }
    const unknown = await request(B(), 'GET', `/api/orgs/${w.org.id}/events/evt_${'x'.repeat(22)}/promo-codes`, { token: blocked.token });
    expect(unknown.body).toEqual((await request(B(), 'GET', url, { token: blocked.token })).body);
    for (const [m, u] of [['POST', url], ['GET', url], ['PATCH', `${url}/${pid}`]] as const) err(await request(B(), m, u, { body: {} }), 401, 'unauthenticated');
    const other = await mkSale(B(), [{}]);
    err(await request(B(), 'GET', url, { token: other.owner.token }), 404, 'not_found');
  });
});
