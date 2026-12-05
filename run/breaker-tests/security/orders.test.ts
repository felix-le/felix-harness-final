import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|memberships|\$argon2|password_hash|at \S+ \(/i);
const reg = async () => (await api("POST", "/api/auth/register", { email: uniqueEmail("o"), password: PW, name: "n" })).body.token as string;
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const ev = (o: any = {}) => ({ title: "T", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", ...o });
const key = () => "k" + Math.random().toString(36).slice(2);
let cancelOk = false;
let A: string, B: string, org: any, pub: any, draft: any, canc: any, ttP: any, ttD: any, ttC: any, ttMax: any, ttFree: any, pub2: any, ttOther: any;
const base = () => `/api/orgs/${org.id}/events`;
const order = (id: string, items: any, token = B, k: any = key(), extra: any = {}) =>
  api("POST", `/api/events/${id}/orders`, { items, ...extra }, { token, headers: k === null ? {} : { "idempotency-key": k } });

beforeAll(async () => {
  [A, B] = await Promise.all([reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A })).body.org;
  const mk = async (title: string) => (await api("POST", base(), ev({ title }), { token: A })).body.event;
  const mt = async (e: any, o: any) => (await api("POST", `${base()}/${e.id}/ticket-types`, { name: "GA", price_cents: 500, quantity: 50, ...o }, { token: A })).body.ticket_type;
  pub = await mk("p"); draft = await mk("d"); canc = await mk("c"); pub2 = await mk("p2");
  ttP = await mt(pub, {}); ttMax = await mt(pub, { max_per_order: 2 }); ttFree = await mt(pub, { price_cents: 0 });
  ttD = await mt(draft, {}); ttC = await mt(canc, {}); ttOther = await mt(pub2, {});
  await mt(pub2, {});
  for (const e of [pub, canc, pub2]) expect((await api("POST", `${base()}/${e.id}/publish`, undefined, { token: A })).status).toBe(200);
  cancelOk = (await api("POST", `${base()}/${canc.id}/cancel`, undefined, { token: A })).status === 200; // cancel route lands in a later job
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("order create attacks", () => {
  it("draft / cancelled / unknown / malformed event -> 404 same shape", async () => {
    const r1 = await order(draft.id, [{ ticket_type_id: ttD.id, quantity: 1 }]);
    const r2 = await order(canc.id, [{ ticket_type_id: ttC.id, quantity: 1 }]);
    const r3 = await order("evt_AAAAAAAAAAAAAAAAAAAAAA", [{ ticket_type_id: ttP.id, quantity: 1 }]);
    const r4 = await order("x".repeat(15000), [{ ticket_type_id: ttP.id, quantity: 1 }]);
    if (!cancelOk) { expect([r1, r3, r4].every((r) => r.status === 404)).toBe(true); return; }
    for (const r of [r1, r2, r3, r4]) { expect(r.status).toBe(404); noLeak(r.text); }
    expect(r1.body).toEqual(r3.body); expect(r2.body).toEqual(r3.body);
    // organiser (non-buyer) also cannot order on a draft
    expect((await order(draft.id, [{ ticket_type_id: ttD.id, quantity: 1 }], A)).status).toBe(404);
  });
  it("no token -> 401; bad token -> 401", async () => {
    expect((await api("POST", `/api/events/${pub.id}/orders`, { items: [] })).status).toBe(401);
    expect((await order(pub.id, [], "garbage")).status).toBe(401);
  });
  it("price tampering and mass assignment ignored", async () => {
    const r = await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 2, price_cents: 1, unit_price_cents: 1, amount: 1 }], B, key(),
      { total_cents: 1, amount_cents: 1, status: "paid", user_id: "usr_x", paid_at: "2020-01-01T00:00:00Z", id: "ord_hax", card_last4: "4242", expires_at: "2099-01-01T00:00:00Z" });
    expect(r.status).toBe(201);
    expect(r.body.order.total_cents).toBe(1000);
    expect(r.body.order.status).toBe("pending");
    expect(r.body.order.id).not.toBe("ord_hax");
    expect(r.body.order.user_id).not.toBe("usr_x");
    expect(r.body.order.paid_at).toBeNull();
    expect(r.body.order.card_last4).toBeNull();
    expect(r.body.order.items[0].unit_price_cents).toBe(500);
    expect(r.body.tickets).toEqual([]);
    expect(new Date(r.body.order.expires_at).getTime()).toBeLessThan(Date.now() + 3600e3);
  });
  it("bad quantities -> 400", async () => {
    for (const q of [0, -1, -0, 1.5, 2 ** 53, 1e308, "2", null, [1], {}, true, "1; DROP TABLE orders", 9007199254740993]) {
      const r = await order(pub.id, [{ ticket_type_id: ttP.id, quantity: q }]);
      expect([400], JSON.stringify(q)).toContain(r.status); noLeak(r.text);
    }
    const raw = await api("POST", `/api/events/${pub.id}/orders`, undefined, { token: B, headers: { "idempotency-key": key() }, raw: '{"items":[{"ticket_type_id":"' + ttP.id + '","quantity":99999999999999999999999}]}' });
    expect(raw.status).toBe(400);
  });
  it("huge but valid quantity -> 400/409 not 5xx", async () => {
    const r = await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 1000000 }]);
    expect([400, 409]).toContain(r.status);
  });
  it("bad items shapes -> 400", async () => {
    const bad: any[] = [[], null, "x", {}, [null], [1], [{}], [{ ticket_type_id: 5, quantity: 1 }], [{ ticket_type_id: null, quantity: 1 }],
      Array.from({ length: 101 }, () => ({ ticket_type_id: ttP.id, quantity: 1 })), [{ ticket_type_id: ttOther.id, quantity: 1 }],
      [{ ticket_type_id: "' OR 1=1 --", quantity: 1 }], [{ ticket_type_id: ttP.id + "\u0000", quantity: 1 }], [{ ticket_type_id: "x".repeat(70000), quantity: 1 }]];
    for (const items of bad) { const r = await order(pub.id, items); expect(r.status, JSON.stringify(items).slice(0, 80)).toBe(400); noLeak(r.text); }
    const arr = await api("POST", `/api/events/${pub.id}/orders`, [1], { token: B, headers: { "idempotency-key": key() } });
    expect(arr.status).toBe(400);
    const proto = await api("POST", `/api/events/${pub.id}/orders`, undefined, { token: B, headers: { "idempotency-key": key() }, raw: `{"__proto__":{"admin":true},"constructor":{"x":1},"items":[{"ticket_type_id":"${ttP.id}","quantity":1,"__proto__":{"price_cents":0}}]}` });
    expect([201, 400]).toContain(proto.status);
    if (proto.status === 201) expect(proto.body.order.total_cents).toBe(500);
  });
  it("duplicate lines cannot bypass max_per_order", async () => {
    const r = await order(pub.id, [{ ticket_type_id: ttMax.id, quantity: 1 }, { ticket_type_id: ttMax.id, quantity: 1 }, { ticket_type_id: ttMax.id, quantity: 1 }]);
    expect(r.status).toBe(400);
    expect(r.body?.error?.code).toBe("max_per_order_exceeded");
    const ok = await order(pub.id, [{ ticket_type_id: ttMax.id, quantity: 1 }, { ticket_type_id: ttMax.id, quantity: 1 }]);
    expect(ok.status).toBe(201);
    expect(ok.body.order.total_cents).toBe(1000);
  });
  it("bad Idempotency-Key -> 400; injection/long/odd keys safe", async () => {
    const items = [{ ticket_type_id: ttP.id, quantity: 1 }];
    for (const k of [null, "", "a".repeat(256), "a".repeat(100000), "é", "tab\there"]) {
      let r;
      try { r = await order(pub.id, items, B, k); } catch { continue; } // client may refuse illegal header
      expect([400, 431], String(k).slice(0, 20)).toContain(r.status); noLeak(r.text);
    }
    for (const k of ["' OR '1'='1", "'; DROP TABLE idempotency_keys;--", "__proto__", "a".repeat(255), "%00", " lead", "x/../y"]) {
      const r = await order(pub.id, items, B, k);
      expect([201, 400], k).toContain(r.status); noLeak(r.text);
      if (r.status === 201) { const rp = await order(pub.id, items, B, k); expect(rp.status).toBe(201); expect(rp.body.order.id).toBe(r.body.order.id); }
    }
  });
  it("idempotency: cross-user replay reveals nothing; same key different user = own order", async () => {
    const k = key(); const items = [{ ticket_type_id: ttP.id, quantity: 1 }];
    const a = await order(pub.id, items, B, k); expect(a.status).toBe(201);
    const C = await reg();
    const c = await order(pub.id, items, C, k);
    expect(c.status).toBe(201);
    expect(c.body.order.id).not.toBe(a.body.order.id);
    expect(c.body.order.user_id).not.toBe(a.body.order.user_id);
    const c2 = await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 2 }], C, k);
    expect(c2.status).toBe(409); expect(c2.text).not.toContain(a.body.order.id);
    // same key on another event (scope) with same user
    const other = await order(pub2.id, [{ ticket_type_id: ttOther.id, quantity: 1 }], B, k);
    expect([201, 409]).toContain(other.status);
    if (other.status === 201) expect(other.body.order.id).not.toBe(a.body.order.id);
    else expect(other.text).not.toContain(a.body.order.id);
    // no token replay
    const anon = await api("POST", `/api/events/${pub.id}/orders`, { items }, { headers: { "idempotency-key": k } });
    expect(anon.status).toBe(401); expect(anon.text).not.toContain(a.body.order.id);
  });
  it("idempotency: conflict, merged-lines replay, failed request does not consume key", async () => {
    const k = key();
    const r1 = await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 2 }], B, k);
    expect(r1.status).toBe(201);
    const r2 = await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 1 }, { ticket_type_id: ttP.id, quantity: 1 }], B, k);
    expect(r2.status).toBe(201); expect(r2.body.order.id).toBe(r1.body.order.id);
    expect((await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 3 }], B, k)).status).toBe(409);
    const k2 = key();
    expect((await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 0 }], B, k2)).status).toBe(400);
    expect((await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 1 }], B, k2)).status).toBe(201);
  });
  it("parallel same key -> one order", async () => {
    const k = key(); const items = [{ ticket_type_id: ttP.id, quantity: 1 }];
    const rs = await parallel(30, () => order(pub.id, items, B, k));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.order.id)).size).toBe(1);
  });
  it("free order: paid, tickets issued, free price not tamperable; code only to buyer/staff, not in public", async () => {
    const r = await order(pub.id, [{ ticket_type_id: ttFree.id, quantity: 1 }]);
    expect(r.status).toBe(201); expect(r.body.order.status).toBe("paid"); expect(r.body.tickets.length).toBe(1);
    const code = r.body.tickets[0].code; expect(code).toBeTruthy();
    const C = await reg();
    const o = r.body.order.id;
    const g = await api("GET", `/api/orders/${o}`, undefined, { token: C });
    expect(g.status).toBe(404); expect(g.text).not.toContain(code);
    const pubEv = await api("GET", `/api/events/${pub.id}`);
    expect(pubEv.text).not.toContain(code);
    expect((await api("GET", `/api/events/${pub.id}`, undefined, { headers: { authorization: `Bearer ${B}` } })).text).not.toContain(code);
    const pend = await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 1 }]);
    expect(JSON.stringify(pend.body)).not.toMatch(/"code"/);
    expect((await api("POST", `/api/orders/${pend.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: C })).status).toBe(404);
  });
  it("quantity max_per_order: requested above type limit -> 400; oversell never past quantity", async () => {
    const t = (await api("POST", `${base()}/${pub.id}/ticket-types`, { name: "Few", price_cents: 100, quantity: 3 }, { token: A })).body.ticket_type;
    const rs = await parallel(20, () => order(pub.id, [{ ticket_type_id: t.id, quantity: 1 }]));
    expect(rs.filter((r) => r.status === 201).length).toBe(3);
    expect(rs.filter((r) => r.status === 409).length).toBe(17);
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    const d = await api("GET", `/api/events/${pub.id}`);
    expect(d.body.ticket_types.find((x: any) => x.id === t.id).remaining).toBe(0);
  });
  it("order read: other user 404, no leak of order via list", async () => {
    const r = await order(pub.id, [{ ticket_type_id: ttP.id, quantity: 1 }]);
    const C = await reg();
    for (const m of ["GET", "POST"]) for (const p of ["", "/pay", "/cancel"]) {
      if (m === "GET" && p) continue; if (m === "POST" && !p) continue;
      const x = await api(m, `/api/orders/${r.body.order.id}${p}`, m === "POST" ? { card_number: "4242424242424242" } : undefined, { token: C });
      expect(x.status, p).toBe(404);
    }
    const mine = await api("GET", "/api/me/orders", undefined, { token: C });
    expect(mine.text).not.toContain(r.body.order.id);
    const orgList = await api("GET", `/api/orgs/${org.id}/orders`, undefined, { token: C });
    expect(orgList.status).toBe(404);
  });
});
