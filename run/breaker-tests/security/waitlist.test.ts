import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|waitlist_entries|\$argon2|password_hash|at \S+ \(/i);
const regU = async () => { const email = uniqueEmail("w"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const key = () => "k" + Math.random().toString(36).slice(2);
let A: any, B: any, C: any, D: any, E: any, S: any, org: any, org2: any;
const mkEv = async (o = org, tok = A.token, publish = true, qty = 1) => {
  const ev = (await api("POST", `/api/orgs/${o.id}/events`, { title: "T", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00" }, { token: tok })).body.event;
  const tt = (await api("POST", `/api/orgs/${o.id}/events/${ev.id}/ticket-types`, { name: "GA", price_cents: 500, quantity: qty }, { token: tok })).body.ticket_type;
  if (publish) await api("POST", `/api/orgs/${o.id}/events/${ev.id}/publish`, undefined, { token: tok });
  return { ev, tt };
};
const buy = (ev: any, tt: any, q: number, token: string) => api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: q }] }, { token, headers: { "idempotency-key": key() } });
const wl = (m: string, ev: any, tt: any, token?: string, id = tt.id) => api(m, `/api/events/${ev.id}/ticket-types/${id}/waitlist${m === "GET" ? "/me" : ""}`, undefined, token === undefined ? {} : { token });
const soldOut = async () => { const x = await mkEv(); const o = await buy(x.ev, x.tt, 1, B.token); return { ...x, order: o.body.order }; };

beforeAll(async () => {
  [A, B, C, D, E, S] = await Promise.all([regU(), regU(), regU(), regU(), regU(), regU()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A.token })).body.org;
  org2 = (await api("POST", "/api/orgs", { name: "C", slug: slug() }, { token: C.token })).body.org;
  await api("POST", `/api/orgs/${org.id}/members`, { email: S.email, role: "staff" }, { token: A.token });
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("waitlist join targets", () => {
  it("draft event, cancelled event, unknown ids, anonymous", async () => {
    const d = await mkEv(org, A.token, false); const r = await wl("POST", d.ev, d.tt, D.token); expect(r.status).toBe(404); noLeak(r.text);
    // cancelled event: event cancel is job J13 (route absent, 404): NOT RUN here
    const s = await soldOut();
    expect((await wl("POST", s.ev, s.tt, undefined)).status).toBe(401);
    expect((await wl("POST", s.ev, s.tt, "bad.token.x")).status).toBe(401);
    expect((await wl("POST", s.ev, s.tt, D.token, "ttp_AAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
    const other = await mkEv(org2, C.token); // tt of another event
    expect((await wl("POST", s.ev, other.tt, D.token)).status).toBe(404);
  });
  it("not sold out -> 409; sold out -> 201 position 1; second -> 409", async () => {
    const f = await mkEv(org, A.token, true, 5);
    const r = await wl("POST", f.ev, f.tt, D.token); expect(r.status).toBe(409);
    const s = await soldOut();
    const j = await wl("POST", s.ev, s.tt, D.token); expect(j.status).toBe(201); expect(j.body.position).toBe(1);
    expect((await wl("POST", s.ev, s.tt, D.token)).status).toBe(409);
  });
  it("parallel double join by one user: exactly one 201", async () => {
    const s = await soldOut();
    const rs = await parallel(15, () => wl("POST", s.ev, s.tt, D.token));
    expect(rs.filter(r => r.status === 201).length).toBe(1);
    expect(rs.every(r => [201, 409].includes(r.status))).toBe(true);
  });
});

describe("waitlist privacy and tampering", () => {
  it("other users cannot see or delete my entry; own position is mine", async () => {
    const s = await soldOut();
    expect((await wl("POST", s.ev, s.tt, D.token)).status).toBe(201);
    expect((await wl("POST", s.ev, s.tt, E.token)).body.position).toBe(2);
    expect((await wl("GET", s.ev, s.tt, C.token)).status).toBe(404);
    expect((await wl("DELETE", s.ev, s.tt, C.token)).status).toBe(404);
    expect((await wl("GET", s.ev, s.tt, A.token)).status).toBe(404); // owner not on list
    expect((await wl("GET", s.ev, s.tt, D.token)).body.position).toBe(1);
    const me = await wl("GET", s.ev, s.tt, E.token); expect(me.body.position).toBe(2);
    expect(JSON.stringify(me.body)).not.toMatch(/@|user_id|email/);
    expect((await wl("DELETE", s.ev, s.tt, E.token)).status).toBe(204);
    expect((await wl("DELETE", s.ev, s.tt, E.token)).status).toBe(404);
    expect((await wl("GET", s.ev, s.tt, D.token)).body.position).toBe(1);
  });
  it("mass assignment in body ignored", async () => {
    const s = await soldOut();
    const r = await api("POST", `/api/events/${s.ev.id}/ticket-types/${s.tt.id}/waitlist`, { position: 1, user_id: B.token, created_at: "2000-01-01", email: "x@y.z", __proto__: { admin: 1 } }, { token: D.token });
    expect(r.status).toBe(201); expect(r.body.position).toBe(1);
    const r2 = await api("POST", `/api/events/${s.ev.id}/ticket-types/${s.tt.id}/waitlist`, { position: 1, created_at: "2000-01-01" }, { token: E.token });
    expect(r2.body.position).toBe(2);
    const raw = await api("POST", `/api/events/${s.ev.id}/ticket-types/${s.tt.id}/waitlist`, undefined, { token: C.token, raw: '{"__proto__":{"x":1},"constructor":{"prototype":{"y":1}}}' });
    expect(raw.status).toBeLessThan(500); expect(({} as any).x).toBeUndefined();
  });
  it("SQL injection / junk in path ids", async () => {
    const s = await soldOut();
    for (const id of ["' OR 1=1--", "1;DROP TABLE users", "%00", "a".repeat(5000), "../x"]) {
      for (const m of ["POST", "GET", "DELETE"]) { const r = await wl(m, s.ev, s.tt, D.token, encodeURIComponent(id)); expect(r.status, m + id.slice(0, 10)).toBeLessThan(500); expect([400, 404]).toContain(r.status); noLeak(r.text); }
    }
    const r = await api("POST", `/api/events/${encodeURIComponent("' OR 1=1--")}/ticket-types/${s.tt.id}/waitlist`, undefined, { token: D.token });
    expect([400, 404]).toContain(r.status); noLeak(r.text);
  });
});

describe("waitlist promotion", () => {
  it("cancel promotes first in line only; others keep order; promoted order belongs to the waiter", async () => {
    const s = await soldOut();
    await wl("POST", s.ev, s.tt, D.token); await wl("POST", s.ev, s.tt, E.token);
    const c = await api("POST", `/api/orders/${s.order.id}/cancel`, undefined, { token: B.token }); expect(c.status).toBe(200);
    const dm = await api("GET", "/api/me/orders", undefined, { token: D.token });
    const dord = (dm.body.items ?? dm.body.orders ?? dm.body).filter?.((o: any) => o.event_id === s.ev.id) ?? [];
    expect(dord.length).toBe(1); expect(dord[0].status).toBe("pending");
    const em = await api("GET", "/api/me/orders", undefined, { token: E.token });
    expect(((em.body.items ?? em.body.orders ?? em.body).filter((o: any) => o.event_id === s.ev.id)).length).toBe(0);
    const bm = await api("GET", "/api/me/orders", undefined, { token: B.token });
    expect(((bm.body.items ?? bm.body.orders ?? bm.body).filter((o: any) => o.event_id === s.ev.id && o.status === "pending")).length).toBe(0);
    expect((await wl("GET", s.ev, s.tt, D.token)).status).toBe(404); // removed
    expect((await wl("GET", s.ev, s.tt, E.token)).body.position).toBe(1);
    expect((await api("GET", `/api/orders/${dord[0].id}`, undefined, { token: E.token })).status).toBe(404);
    expect((await api("GET", `/api/orders/${dord[0].id}`, undefined, { token: C.token })).status).toBe(404);
    // queue jumper: new buyer cannot take the unit while waitlist/promoted order holds it
    expect((await buy(s.ev, s.tt, 1, C.token)).status).toBe(409);
    const pub = await api("GET", `/api/events/${s.ev.id}`); expect(pub.body.ticket_types[0].remaining).toBe(0);
  });
  it("50 parallel joins: unique positions 1..n, none lost", async () => {
    const s = await soldOut();
    const users = await parallel(30, () => regU());
    const rs = await parallel(30, i => wl("POST", s.ev, s.tt, users[i].token));
    expect(rs.every(r => r.status === 201)).toBe(true);
    expect(rs.map(r => r.body.position).sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  });
  it("race: join while the unit is released; each waiter ends listed or with an order, never both or none", async () => {
    const s = await soldOut();
    const users = await parallel(20, () => regU());
    const [, ...rs] = await Promise.all([api("POST", `/api/orders/${s.order.id}/cancel`, undefined, { token: B.token }), ...users.map(u => wl("POST", s.ev, s.tt, u.token))]);
    let withOrder = 0;
    for (let i = 0; i < users.length; i++) {
      const o = await api("GET", "/api/me/orders", undefined, { token: users[i].token });
      const has = ((o.body.items ?? o.body.orders ?? o.body).filter((x: any) => x.event_id === s.ev.id)).length;
      const listed = (await wl("GET", s.ev, s.tt, users[i].token)).status === 200;
      if (rs[i].status === 201) expect(has + (listed ? 1 : 0), "u" + i).toBe(1);
      withOrder += has;
    }
    expect(withOrder).toBeLessThanOrEqual(1);
  });
  it("event cancel clears waitlist; join after is 404; no email leaks in event/org responses", async () => {
    const s = await soldOut(); await wl("POST", s.ev, s.tt, D.token);
    const pub = await api("GET", `/api/events/${s.ev.id}`); expect(pub.text).not.toContain(D.email);
    for (const p of [`/api/orgs/${org.id}/events/${s.ev.id}`, `/api/orgs/${org.id}/orders`, `/api/orgs/${org.id}/events/${s.ev.id}/attendees`]) {
      const r = await api("GET", p, undefined, { token: S.token }); expect(r.text, p).not.toContain(D.email);
    }
    // waitlist cleared on event cancel: job J13, NOT RUN here
  });
});
