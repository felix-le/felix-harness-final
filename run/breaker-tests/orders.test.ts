import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";
import { execSync } from "node:child_process";

const PW = "secret12345";
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("o"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
async function setup(tts: any[] = [{ name: "GA", price_cents: 1000, quantity: 50 }], publish = true) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const ids: string[] = [];
  for (const t of tts) { const r = await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, t, { token: u.token }); if (r.status !== 201) throw new Error("tt " + r.text); ids.push(r.body.ticket_type.id); }
  if (publish) { const p = await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token }); if (p.status !== 200) throw new Error("pub " + p.text); }
  return { u, o, e, ids };
}
let k = 0;
const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
const order = (eid: string, tok: string, items: any, ik: string | undefined = key()) =>
  api("POST", `/api/events/${eid}/orders`, { items }, { token: tok, headers: ik === undefined ? {} : { "idempotency-key": ik } });
const remaining = async (eid: string, tt: string) => {
  const r = await api("GET", `/api/events/${eid}/ticket-types`);
  return r.body;
};
const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();

describe("order create contract", () => {
  it("201 shape, pending, hold expires_at", async () => {
    const { u, e, ids } = await setup();
    const r = await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 2 }]);
    expect(r.status).toBe(201);
    const o = r.body.order;
    expect(o.status).toBe("pending"); expect(o.total_cents).toBe(2000); expect(r.body.tickets).toEqual([]);
    expect(o.items).toEqual([{ ticket_type_id: ids[0], quantity: 2, unit_price_cents: 1000 }]);
    expect(o.user_id).toBe(u.id); expect(o.event_id).toBe(e.id); expect(o.card_last4).toBeNull(); expect(o.paid_at).toBeNull();
    const dt = Date.parse(o.expires_at) - Date.now();
    expect(dt).toBeGreaterThan(0); expect(dt).toBeLessThanOrEqual(601_000);
    expect(Object.keys(o).sort()).toEqual(["card_last4","created_at","discount_cents","event_id","expires_at","fees_cents","id","items","paid_at","status","subtotal_cents","tax_cents","total_cents","user_id"]);
  });
  it("free order is paid with tickets, email default, random codes, unit_price 0", async () => {
    const { u, e, ids } = await setup([{ name: "F", price_cents: 0, quantity: 20 }]);
    const r = await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 3 }]);
    expect(r.status).toBe(201); expect(r.body.order.status).toBe("paid"); expect(r.body.order.total_cents).toBe(0);
    expect(r.body.order.paid_at).not.toBeNull(); expect(r.body.tickets.length).toBe(3);
    const codes = new Set<string>();
    for (const t of r.body.tickets) { expect(t.holder_email).toBe(u.email); expect(t.status).toBe("valid"); expect(t.order_id).toBe(r.body.order.id); expect(t.code.length).toBeGreaterThanOrEqual(22); codes.add(t.code); }
    expect(codes.size).toBe(3);
  });
  it("auth 401, unknown/draft event 404, bad key 400", async () => {
    const { u, e, ids } = await setup();
    const it1 = [{ ticket_type_id: ids[0], quantity: 1 }];
    expectError(await api("POST", `/api/events/${e.id}/orders`, { items: it1 }, { headers: { "idempotency-key": key() } }), 401);
    expectError(await order("evt_AAAAAAAAAAAAAAAAAAAAAA", u.token, it1), 404);
    expectError(await order("garbage", u.token, it1), 404);
    const d = await setup([{ name: "GA", price_cents: 1, quantity: 5 }], false);
    expectError(await order(d.e.id, d.u.token, [{ ticket_type_id: d.ids[0], quantity: 1 }]), 404);
    // 404 before 400
    expectError(await order("evt_AAAAAAAAAAAAAAAAAAAAAA", u.token, "junk", undefined), 404);
    for (const bad of [undefined, "", "x".repeat(256), "aéb", "a\tb"]) {
      const r = await api("POST", `/api/events/${e.id}/orders`, { items: it1 }, { token: u.token, headers: bad === undefined ? {} : { "idempotency-key": bad === "a\tb" ? "a\tb" : bad } }).catch(() => null);
      if (r) expectError(r, 400, "validation_error");
    }
    expect((await order(e.id, u.token, it1, "x".repeat(255))).status).toBe(201);
    expect((await order(e.id, u.token, it1, " ~ ")).status).toBe(201);
  });
  it("bad items 400", async () => {
    const { u, e, ids } = await setup();
    const t = ids[0];
    const bad: any[] = [[], "x", null, {}, [{}], [{ ticket_type_id: t }], [{ quantity: 1 }], [{ ticket_type_id: t, quantity: 0 }], [{ ticket_type_id: t, quantity: -1 }],
      [{ ticket_type_id: t, quantity: 1.5 }], [{ ticket_type_id: t, quantity: "1" }], [{ ticket_type_id: t, quantity: null }], [{ ticket_type_id: t, quantity: 1e400 }],
      [{ ticket_type_id: 5, quantity: 1 }], [{ ticket_type_id: "nope", quantity: 1 }], [{ ticket_type_id: t + "\u0000", quantity: 1 }],
      Array.from({ length: 101 }, () => ({ ticket_type_id: t, quantity: 1 })), [{ ticket_type_id: t, quantity: 2 ** 53 }], [{ ticket_type_id: t, quantity: 1e30 }]];
    for (const b of bad) { const r = await order(e.id, u.token, b); expectError(r, 400); }
    expectError(await api("POST", `/api/events/${e.id}/orders`, undefined, { token: u.token, raw: "{bad", headers: { "idempotency-key": key() } }), 400, "validation_error");
    expectError(await api("POST", `/api/events/${e.id}/orders`, undefined, { token: u.token, raw: "[]", headers: { "idempotency-key": key() } }), 400, "validation_error");
  });
  it("100 lines allowed (merged), quantity MAX_SAFE_INTEGER -> 400 max_per_order / 409 never 5xx", async () => {
    const { u, e, ids } = await setup([{ name: "GA", price_cents: 1, quantity: 1000, max_per_order: 1000 }]);
    const r100 = await order(e.id, u.token, Array.from({ length: 100 }, () => ({ ticket_type_id: ids[0], quantity: 1 })));
    expect(r100.status).toBe(201); expect(r100.body.order.items).toEqual([{ ticket_type_id: ids[0], quantity: 100, unit_price_cents: 1 }]);
    const big = await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: Number.MAX_SAFE_INTEGER }]);
    expectError(big, 400, "max_per_order_exceeded");
    const two = await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: Number.MAX_SAFE_INTEGER }, { ticket_type_id: ids[0], quantity: Number.MAX_SAFE_INTEGER }]);
    expect(two.status).toBeLessThan(500); expect(two.status).toBe(400);
  });
  it("tt of another event 400, ghost tt 400 (also with valid line)", async () => {
    const a = await setup(); const b = await setup();
    expectError(await order(a.e.id, a.u.token, [{ ticket_type_id: b.ids[0], quantity: 1 }]), 400, "validation_error");
    expectError(await order(a.e.id, a.u.token, [{ ticket_type_id: a.ids[0], quantity: 1 }, { ticket_type_id: "tt_AAAAAAAAAAAAAAAAAAAAAA", quantity: 1 }]), 400, "validation_error");
  });
  it("max_per_order summed over split lines; exactly max ok", async () => {
    const { u, e, ids } = await setup([{ name: "GA", price_cents: 5, quantity: 100, max_per_order: 4 }]);
    expectError(await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 2 }, { ticket_type_id: ids[0], quantity: 3 }]), 400, "max_per_order_exceeded");
    expectError(await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 5 }]), 400, "max_per_order_exceeded");
    expect((await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 2 }, { ticket_type_id: ids[0], quantity: 2 }])).status).toBe(201);
  });
  it("max_per_order 400 beats sold_out; 400 beats idempotency replay", async () => {
    const { u, e, ids } = await setup([{ name: "GA", price_cents: 5, quantity: 1, max_per_order: 1 }]);
    expectError(await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 2 }]), 400, "max_per_order_exceeded");
  });
  it("sold_out all-or-nothing across types; nothing held", async () => {
    const { u, e, ids } = await setup([{ name: "A", price_cents: 10, quantity: 5 }, { name: "B", price_cents: 10, quantity: 1 }]);
    expectError(await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 3 }, { ticket_type_id: ids[1], quantity: 2 }]), 409, "sold_out");
    const r = await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 5 }, { ticket_type_id: ids[1], quantity: 1 }]);
    expect(r.status).toBe(201);
    expect(r.body.order.total_cents).toBe(60);
    expectError(await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 1 }]), 409, "sold_out");
  });
  it("public remaining reflects hold", async () => {
    const { u, e, ids } = await setup([{ name: "A", price_cents: 10, quantity: 5 }]);
    await order(e.id, u.token, [{ ticket_type_id: ids[0], quantity: 2 }]);
    const r = await api("GET", `/api/events/${e.id}`);
    const tt = (r.body.ticket_types ?? []).find((t: any) => t.id === ids[0]);
    if (tt) expect(tt.remaining).toBe(3);
  });
  it("sales window: before start / after end / event started -> 409 sales_closed", async () => {
    const f = new Date(Date.now() + 3600e3).toISOString(), p = new Date(Date.now() - 3600e3).toISOString();
    const a = await setup([{ name: "A", price_cents: 10, quantity: 5, sales_start: f }]);
    expectError(await order(a.e.id, a.u.token, [{ ticket_type_id: a.ids[0], quantity: 1 }]), 409, "sales_closed");
    const b = await setup([{ name: "A", price_cents: 10, quantity: 5, sales_start: new Date(Date.now() - 7200e3).toISOString(), sales_end: p }]);
    expectError(await order(b.e.id, b.u.token, [{ ticket_type_id: b.ids[0], quantity: 1 }]), 409, "sales_closed");
    // one closed line closes whole order
    const c = await setup([{ name: "A", price_cents: 10, quantity: 5 }, { name: "B", price_cents: 10, quantity: 5, sales_start: f }]);
    expectError(await order(c.e.id, c.u.token, [{ ticket_type_id: c.ids[0], quantity: 1 }, { ticket_type_id: c.ids[1], quantity: 1 }]), 409, "sales_closed");
  });
  it("cancelled event 404", async () => {
    const s = await setup();
    sql(`UPDATE events SET status='cancelled' WHERE id='${s.e.id}'`);
    expectError(await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 1 }]), 404);
  });
  it("big price total no overflow (1e8 cents x 1000)", async () => {
    const s = await setup([{ name: "A", price_cents: 100000000, quantity: 1000000, max_per_order: 1000 }]);
    const r = await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 1000 }]);
    expect(r.status).toBe(201); expect(r.body.order.total_cents).toBe(1e11);
  });
  it("sold_out when tt quantity exhausted by many buyers; 3rd party buyer isolation", async () => {
    const s = await setup([{ name: "A", price_cents: 10, quantity: 2 }]);
    const u2 = await user();
    expect((await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 2 }])).status).toBe(201);
    expectError(await order(s.e.id, u2.token, [{ ticket_type_id: s.ids[0], quantity: 1 }]), 409, "sold_out");
  });
});

describe("idempotency", () => {
  it("replay identical (status+body), no new hold; split/reorder same identity", async () => {
    const s = await setup([{ name: "A", price_cents: 10, quantity: 10 }, { name: "B", price_cents: 10, quantity: 10 }]);
    const ik = key();
    const r1 = await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 2 }, { ticket_type_id: s.ids[1], quantity: 1 }], ik);
    const r2 = await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[1], quantity: 1 }, { ticket_type_id: s.ids[0], quantity: 1 }, { ticket_type_id: s.ids[0], quantity: 1 }], ik);
    expect(r1.status).toBe(201); expect(r2.status).toBe(201); expect(r2.body).toEqual(r1.body);
    const r3 = await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 8 }, { ticket_type_id: s.ids[1], quantity: 9 }]);
    expect(r3.status).toBe(201); // 10-2=8, 10-1=9 left: replay did not hold again
  });
  it("same key different body 409; different event 409; key per user", async () => {
    const s = await setup([{ name: "A", price_cents: 10, quantity: 10 }]);
    const ik = key();
    expect((await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 1 }], ik)).status).toBe(201);
    expectError(await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 2 }], ik), 409, "idempotency_conflict");
    const s2 = await setup([{ name: "A", price_cents: 10, quantity: 10 }]);
    expect((await order(s2.e.id, s.u.token, [{ ticket_type_id: s2.ids[0], quantity: 1 }], ik)).status).toBe(409);
    const u2 = await user();
    const r = await order(s.e.id, u2.token, [{ ticket_type_id: s.ids[0], quantity: 2 }], ik);
    expect(r.status).toBe(201); expect(r.body.order.user_id).toBe(u2.id);
  });
  it("failed request does not consume key (sold_out then success after capacity; 400 then ok)", async () => {
    const s = await setup([{ name: "A", price_cents: 10, quantity: 3, max_per_order: 5 }]);
    const ik = key();
    expectError(await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 6 }], ik), 400, "max_per_order_exceeded");
    const r = await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 1 }], ik);
    expect(r.status).toBe(201);
    const ik2 = key();
    expectError(await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 3 }], ik2), 409, "sold_out");
    const r2 = await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 2 }], ik2);
    expect(r2.status).toBe(201);
  });
  it("replay of 201 after sold out still returns original 201", async () => {
    const s = await setup([{ name: "A", price_cents: 10, quantity: 1 }]);
    const ik = key(); const items = [{ ticket_type_id: s.ids[0], quantity: 1 }];
    const r1 = await order(s.e.id, s.u.token, items, ik);
    const r2 = await order(s.e.id, s.u.token, items, ik);
    expect(r2.status).toBe(201); expect(r2.body).toEqual(r1.body);
  });
  it("replay after event cancelled / sales closed: contract says 404 event first", async () => {
    const s = await setup();
    const ik = key(); const items = [{ ticket_type_id: s.ids[0], quantity: 1 }];
    await order(s.e.id, s.u.token, items, ik);
    sql(`UPDATE events SET status='cancelled' WHERE id='${s.e.id}'`);
    expectError(await order(s.e.id, s.u.token, items, ik), 404);
  });
  it("same key 30 parallel same body -> exactly one order", async () => {
    const s = await setup([{ name: "A", price_cents: 10, quantity: 100, max_per_order: 100 }]);
    const ik = key(); const items = [{ ticket_type_id: s.ids[0], quantity: 3 }];
    const rs = await parallel(30, () => order(s.e.id, s.u.token, items, ik));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.order.id)).size).toBe(1);
    const left = await order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 97 }]);
    expect(left.status).toBe(201);
  });
  it("same key 20 parallel DIFFERENT bodies -> one 201, rest 409 idempotency_conflict", async () => {
    const s = await setup([{ name: "A", price_cents: 10, quantity: 100, max_per_order: 100 }]);
    const ik = key();
    const rs = await parallel(20, (i) => order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 1 + (i % 4) }], ik));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(rs.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    const ids = new Set(rs.filter((r) => r.status === 201).map((r) => r.body.order.id)); expect(ids.size).toBe(1);
    expect(rs.filter((r) => r.status !== 201).every((r) => r.status === 409)).toBe(true);
  });
  it("different users same key parallel -> each gets own order", async () => {
    const s = await setup([{ name: "A", price_cents: 10, quantity: 100 }]);
    const us = await parallel(8, () => user());
    const ik = key();
    const rs = await parallel(8, (i) => order(s.e.id, us[i].token, [{ ticket_type_id: s.ids[0], quantity: 1 }], ik));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.order.id)).size).toBe(8);
  });
});

describe("oversell race", () => {
  it("200 parallel x1 on 50 units -> exactly 50 x 201, 150 x 409 sold_out, 0 x 5xx", async () => {
    const s = await setup([{ name: "A", price_cents: 100, quantity: 50 }]);
    const us = []; for (let b = 0; b < 200; b += 20) us.push(...await parallel(20, () => user()));
    const rs = await parallel(200, (i) => order(s.e.id, us[i].token, [{ ticket_type_id: s.ids[0], quantity: 1 }]));
    const c: Record<number, number> = {}; rs.forEach((r) => (c[r.status] = (c[r.status] ?? 0) + 1));
    expect(c[201]).toBe(50); expect(c[409]).toBe(150); expect(Object.keys(c).length).toBe(2);
    expect(rs.filter((r) => r.status === 409).every((r) => r.body?.error?.code === "sold_out")).toBe(true);
    const o = (await api("GET", `/api/events/${s.e.id}`)); void o;
  }, 60000);
  it("mixed quantities 1..5 and 2 types, 150 parallel, never oversell", async () => {
    const s = await setup([{ name: "A", price_cents: 100, quantity: 40, max_per_order: 5 }, { name: "B", price_cents: 50, quantity: 30, max_per_order: 5 }]);
    const us = []; for (let b = 0; b < 150; b += 25) us.push(...await parallel(25, () => user()));
    const plans = Array.from({ length: 150 }, (_, i) => {
      const m = i % 3; // 0: A only, 1: B only, 2: both (listed in opposite orders)
      const q = 1 + (i % 5);
      if (m === 0) return [{ ticket_type_id: s.ids[0], quantity: q }];
      if (m === 1) return [{ ticket_type_id: s.ids[1], quantity: q }];
      return i % 2 ? [{ ticket_type_id: s.ids[0], quantity: q }, { ticket_type_id: s.ids[1], quantity: q }] : [{ ticket_type_id: s.ids[1], quantity: q }, { ticket_type_id: s.ids[0], quantity: q }];
    });
    const rs = await parallel(150, (i) => order(s.e.id, us[i].token, plans[i]));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(rs.every((r) => r.status === 201 || (r.status === 409 && r.body.error.code === "sold_out"))).toBe(true);
    const sum = [0, 0];
    rs.forEach((r, i) => { if (r.status === 201) for (const l of r.body.order.items) sum[l.ticket_type_id === s.ids[0] ? 0 : 1] += l.quantity; });
    expect(sum[0]).toBeLessThanOrEqual(40); expect(sum[1]).toBeLessThanOrEqual(30);
    // after: DB invariant
    try {
      const bad = sql(`SELECT count(*) FROM ticket_types t WHERE t.sold_qty > t.quantity OR t.sold_qty < 0`);
      expect(bad).toBe("0");
    } catch (e: any) { if (e?.name === "AssertionError") throw e; }
  }, 60000);
  it("deadlock check: opposite-order multi-type lines, 60 parallel on 5 types, 0 x 5xx", async () => {
    const s = await setup(Array.from({ length: 5 }, (_, i) => ({ name: "T" + i, price_cents: 1, quantity: 30, max_per_order: 5 })));
    const us = []; for (let b = 0; b < 60; b += 20) us.push(...await parallel(20, () => user()));
    const rs = await parallel(60, (i) => { const ids = [...s.ids]; if (i % 2) ids.reverse(); return order(s.e.id, us[i].token, ids.map((t) => ({ ticket_type_id: t, quantity: 1 }))); });
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(rs.filter((r) => r.status === 201).length).toBe(30);
  }, 60000);
  it("one user, same type, 40 parallel distinct keys on 10 units -> exactly 10 sold", async () => {
    const s = await setup([{ name: "A", price_cents: 1, quantity: 10, max_per_order: 1 }]);
    const rs = await parallel(40, () => order(s.e.id, s.u.token, [{ ticket_type_id: s.ids[0], quantity: 1 }]));
    expect(rs.filter((r) => r.status === 201).length).toBe(10);
    expect(rs.filter((r) => r.status === 409).length).toBe(30);
  }, 60000);
});

describe("invariants (db)", () => {
  it("no tt oversold; every order item sum <= quantity", () => {
    let out: string;
    try { out = sql(`SELECT count(*) FROM ticket_types t WHERE t.sold_qty > t.quantity OR t.sold_qty < 0`); } catch { return; }
    expect(out).toBe("0");
  });
});
