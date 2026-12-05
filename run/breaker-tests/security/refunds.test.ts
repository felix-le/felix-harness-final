import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|memberships|\$argon2|password_hash|at \S+ \(/i);
const regU = async () => { const email = uniqueEmail("r"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const key = () => "k" + Math.random().toString(36).slice(2);
let A: any, B: any, C: any, S: any, org: any, org2: any, ev: any, tt: any;
const paid = async (q = 3, token = B.token) => {
  const o = (await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: q }] }, { token, headers: { "idempotency-key": key() } })).body.order;
  const p = await api("POST", `/api/orders/${o.id}/pay`, { card_number: "4242424242424242" }, { token });
  return { order: p.body.order, tickets: p.body.tickets as any[] };
};
const refund = (orgId: string, oid: string, ids: any, token = A.token, k: string | null = key(), extra: any = {}) =>
  api("POST", `/api/orgs/${orgId}/orders/${oid}/refunds`, { ticket_ids: ids, ...extra }, { token, headers: k === null ? {} : { "idempotency-key": k } });
const ledger = (orgId: string, token = A.token, qs = "") => api("GET", `/api/orgs/${orgId}/ledger${qs}`, undefined, { token });

beforeAll(async () => {
  [A, B, C, S] = await Promise.all([regU(), regU(), regU(), regU()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A.token })).body.org;
  org2 = (await api("POST", "/api/orgs", { name: "C", slug: slug() }, { token: C.token })).body.org;
  await api("POST", `/api/orgs/${org.id}/members`, { email: S.email, role: "staff" }, { token: A.token });
  ev = (await api("POST", `/api/orgs/${org.id}/events`, { title: "T", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00" }, { token: A.token })).body.event;
  tt = (await api("POST", `/api/orgs/${org.id}/events/${ev.id}/ticket-types`, { name: "GA", price_cents: 500, quantity: 500 }, { token: A.token })).body.ticket_type;
  await api("POST", `/api/orgs/${org.id}/events/${ev.id}/publish`, undefined, { token: A.token });
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("refund authz", () => {
  it("other org owner, buyer, anonymous: 404/404/401; staff 403; nothing changes", async () => {
    const { order, tickets } = await paid(); const ids = tickets.map(t => t.id);
    expect((await refund(org2.id, order.id, ids, C.token)).status).toBe(404); // own org, foreign order
    expect((await refund(org.id, order.id, ids, C.token)).status).toBe(404); // foreign org
    expect((await refund(org.id, order.id, ids, B.token)).status).toBe(404); // buyer non-member
    expect((await refund(org.id, order.id, ids, "")).status).toBe(401);
    const st = await refund(org.id, order.id, ids, S.token); expect(st.status).toBe(403); noLeak(st.text);
    const g = await api("GET", `/api/orders/${order.id}`, undefined, { token: B.token });
    expect(g.body.order.status).toBe("paid");
    expect(g.body.tickets.every((t: any) => t.status === "valid")).toBe(true);
  });
  it("unknown org/order and junk ids: 404, no leak", async () => {
    const { tickets } = await paid(1);
    for (const id of ["ord_x", "' OR 1=1--", "%00", "a".repeat(5000), "ord_AAAAAAAAAAAAAAAAAAAAAA"]) {
      const r = await refund(org.id, encodeURIComponent(id), [tickets[0].id]); expect(r.status).toBe(404); noLeak(r.text);
    }
    expect((await refund("org_AAAAAAAAAAAAAAAAAAAAAA", "x", [tickets[0].id])).status).toBe(404);
  });
});

describe("refund tampering", () => {
  it("client amounts/status ignored; amount = sum of ticket prices", async () => {
    const { order, tickets } = await paid(3);
    const r = await refund(org.id, order.id, [tickets[0].id], A.token, key(), { amount_cents: 1, total_cents: 99999, status: "paid", order_id: "ord_x", created_at: "2000-01-01" });
    expect(r.status).toBe(201); expect(r.body.refund.amount_cents).toBe(500); expect(r.body.refund.order_id).toBe(order.id);
    expect(r.body.order.status).toBe("partially_refunded"); expect(r.body.order.total_cents).toBe(1500);
  });
  it("ticket ids from another order / other org: 400 and nothing voided", async () => {
    const o1 = await paid(1), o2 = await paid(1);
    const r = await refund(org.id, o1.order.id, [o1.tickets[0].id, o2.tickets[0].id]); expect(r.status).toBe(400);
    expect((await refund(org.id, o1.order.id, ["tkt_nope"])).status).toBe(400);
    const g = await api("GET", `/api/orders/${o2.order.id}`, undefined, { token: B.token });
    expect(g.body.tickets[0].status).toBe("valid");
    expect((await api("GET", `/api/orders/${o1.order.id}`, undefined, { token: B.token })).body.order.status).toBe("paid");
  });
  it("duplicate ticket ids in one request count once", async () => {
    const { order, tickets } = await paid(2); const id = tickets[0].id;
    const r = await refund(org.id, order.id, [id, id, id]);
    expect(r.status).toBe(201); expect(r.body.refund.amount_cents).toBe(500); expect(r.body.refund.ticket_ids).toEqual([id]);
  });
  it("type confusion on ticket_ids / headers", async () => {
    const { order, tickets } = await paid(1);
    for (const v of [null, "tkt", {}, [], [null], [1], [[]], [{}], [tickets[0].id, 5], ["a\u0000b"], ["' OR 1=1--"], Array(1001).fill("x"), undefined]) {
      const r = await refund(org.id, order.id, v); expect(r.status, JSON.stringify(v)?.slice(0, 40)).toBe(400); noLeak(r.text);
    }
    for (const k of [null, "", "x".repeat(256), " ", "a\tb"]) {
      const r = await refund(org.id, order.id, [tickets[0].id], A.token, k as any); expect(r.status, String(k).slice(0, 10)).toBe(400);
    }
    expect((await api("POST", `/api/orgs/${org.id}/orders/${order.id}/refunds`, undefined, { token: A.token, raw: '{"__proto__":{"x":1},"ticket_ids":["' + tickets[0].id + '"]}', headers: { "idempotency-key": key() } })).status).toBeLessThan(500);
    expect(({} as any).x).toBeUndefined();
  });
});

describe("idempotency", () => {
  it("same key: replay; different body: 409 idempotency_conflict", async () => {
    const { order, tickets } = await paid(3); const k = key();
    const a = await refund(org.id, order.id, [tickets[0].id], A.token, k); expect(a.status).toBe(201);
    const b = await refund(org.id, order.id, [tickets[0].id], A.token, k); expect(b.status).toBe(201); expect(b.body.refund.id).toBe(a.body.refund.id);
    const c = await refund(org.id, order.id, [tickets[1].id], A.token, k); expect(c.status).toBe(409); expect(c.body.error.code).toBe("idempotency_conflict");
    const l = await ledger(org.id); expect(l.status).toBe(200);
  });
  it("key reused across orders / by another org owner never leaks or replays foreign result", async () => {
    const o1 = await paid(1), o2 = await paid(1); const k = key();
    expect((await refund(org.id, o1.order.id, [o1.tickets[0].id], A.token, k)).status).toBe(201);
    const x = await refund(org.id, o2.order.id, [o2.tickets[0].id], A.token, k);
    expect(x.status).toBe(409); expect(x.text).not.toContain(o1.order.id);
    const y = await refund(org2.id, o1.order.id, [o1.tickets[0].id], C.token, k);
    expect(y.status).toBe(404); expect(y.text).not.toContain(o1.tickets[0].id.slice(5));
    const g = await api("GET", `/api/orders/${o2.order.id}`, undefined, { token: B.token });
    expect(g.body.order.status).toBe("paid");
  });
});

describe("race over-refund", () => {
  it("30 parallel refunds of one ticket, distinct keys: 1x201, rest 409; one ledger entry", async () => {
    const { order, tickets } = await paid(2);
    const before = (await ledger(org.id)).body.summary.refunded_cents;
    const rs = await parallel(30, () => refund(org.id, order.id, [tickets[0].id]));
    expect(rs.filter(r => r.status === 201).length).toBe(1);
    expect(rs.every(r => r.status === 201 || r.status === 409)).toBe(true);
    expect((await ledger(org.id)).body.summary.refunded_cents - before).toBe(500);
  });
  it("overlapping ticket sets in parallel never exceed order total", async () => {
    const { order, tickets } = await paid(4); const ids = tickets.map(t => t.id);
    const before = (await ledger(org.id)).body.summary.refunded_cents;
    const rs = await parallel(24, i => refund(org.id, order.id, [ids[i % 4], ids[(i + 1) % 4]]));
    expect(rs.every(r => [201, 409].includes(r.status))).toBe(true);
    const g = await api("GET", `/api/orders/${order.id}`, undefined, { token: B.token });
    const voided = g.body.tickets.filter((t: any) => t.status === "void").length;
    expect((await ledger(org.id)).body.summary.refunded_cents - before).toBe(voided * 500);
    expect(voided).toBeLessThanOrEqual(4);
  });
  it("same key in parallel: one refund only", async () => {
    const { order, tickets } = await paid(1); const k = key();
    const before = (await ledger(org.id)).body.summary.refunded_cents;
    const rs = await parallel(20, () => refund(org.id, order.id, [tickets[0].id], A.token, k));
    expect(rs.every(r => r.status === 201 || r.status === 409)).toBe(true);
    expect(new Set(rs.filter(r => r.status === 201).map(r => r.body.refund.id)).size).toBe(1);
    expect((await ledger(org.id)).body.summary.refunded_cents - before).toBe(500);
  });
});

describe("ledger", () => {
  it("authz: owner 200; staff 403; other org 404; buyer 404; anon 401", async () => {
    expect((await ledger(org.id)).status).toBe(200);
    expect((await ledger(org.id, S.token)).status).toBe(403);
    expect((await ledger(org.id, C.token)).status).toBe(404);
    expect((await ledger(org.id, B.token)).status).toBe(404);
    expect((await ledger(org.id, "")).status).toBe(401);
    expect((await ledger("org_AAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
    const o = await ledger(org2.id, C.token); expect(o.body.items).toEqual([]); expect(o.body.summary).toMatchObject({ gross_cents: 0, refunded_cents: 0, net_cents: 0 });
  });
  it("items scoped to org; summary arithmetic consistent", async () => {
    await paid(1);
    const all: any[] = []; let cur: string | null = null;
    do { const r = await ledger(org.id, A.token, `?limit=7${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`); expect(r.status).toBe(200); all.push(...r.body.items); cur = r.body.next_cursor; } while (cur);
    const s = (await ledger(org.id)).body.summary;
    const g = all.filter(e => e.type === "payment").reduce((a, e) => a + e.amount_cents, 0);
    const rf = all.filter(e => e.type === "refund").reduce((a, e) => a + e.amount_cents, 0);
    expect(Number.isInteger(s.gross_cents)).toBe(true);
    expect(s.net_cents).toBe(s.gross_cents - s.refunded_cents);
    expect(s.refunded_cents).toBeLessThanOrEqual(s.gross_cents);
    expect(s.gross_cents).toBe(g); expect(s.refunded_cents).toBe(rf);
    expect(new Set(all.map(e => e.id)).size).toBe(all.length);
  });
  it("cursor injection / forged / cross-org / limit abuse: 400, never 5xx", async () => {
    const p1 = await ledger(org.id, A.token, "?limit=1");
    const cur = p1.body.next_cursor as string; expect(cur).toBeTruthy();
    const bad = ["x", "' OR 1=1--", "%00", "a".repeat(5000), Buffer.from('{"seq":0,"scope":"x"}').toString("base64url"), Buffer.from('{"seq":0}').toString("base64url") + ".AAAA", cur.slice(0, -2) + "AA", cur + cur, ""];
    for (const c of bad) { const r = await ledger(org.id, A.token, `?cursor=${encodeURIComponent(c)}`); expect(r.status, c.slice(0, 30)).toBe(400); noLeak(r.text); }
    const r2 = await ledger(org2.id, C.token, `?cursor=${encodeURIComponent(cur)}`); expect(r2.status).toBe(400);
    const ev2 = await api("GET", `/api/orgs/${org.id}/orders?limit=1`, undefined, { token: A.token });
    if (ev2.body.next_cursor) expect((await ledger(org.id, A.token, `?cursor=${encodeURIComponent(ev2.body.next_cursor)}`)).status).toBe(400);
    for (const l of ["0", "-1", "1.5", "abc", "", "1e2", "' OR 1", "99999999999999999999"]) {
      const r = await ledger(org.id, A.token, `?limit=${encodeURIComponent(l)}`);
      expect(r.status, l).toBe(l === "99999999999999999999" ? r.status : 400); expect(r.status).toBeLessThan(500); noLeak(r.text);
    }
    expect((await ledger(org.id, A.token, "?limit=1&limit=2")).status).toBe(400);
    expect((await ledger(org.id, A.token, "?limit=1000")).body.items.length).toBeLessThanOrEqual(100);
  });
  it("ledger is read-only; mass assignment rejected", async () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      const r = await api(m, `/api/orgs/${org.id}/ledger`, { type: "payment", amount_cents: 999999, items: [] }, { token: A.token });
      expect([404, 405]).toContain(r.status);
    }
    const s = (await ledger(org.id)).body.summary; expect(s.gross_cents).toBeLessThan(999999);
    const l = await ledger(org.id); expect(l.text).not.toMatch(/user_id|email|password|card/i);
  });
  it("free order refund: 0-amount entry, summary delta 0", async () => {
    const f = (await api("POST", `/api/orgs/${org.id}/events/${ev.id}/ticket-types`, { name: "Free", price_cents: 0, quantity: 10 }, { token: A.token })).body.ticket_type;
    const o = await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: f.id, quantity: 1 }] }, { token: B.token, headers: { "idempotency-key": key() } });
    expect(o.status).toBe(201);
    const before = (await ledger(org.id)).body.summary;
    const r = await refund(org.id, o.body.order.id, o.body.tickets.map((t: any) => t.id));
    expect(r.status).toBe(201); expect(r.body.refund.amount_cents).toBe(0);
    expect((await ledger(org.id)).body.summary).toEqual(before);
  });
});
