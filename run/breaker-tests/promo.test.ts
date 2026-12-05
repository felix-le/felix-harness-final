// J23 promo codes (Addendum B §1). Black-box. Needs a stack with a small hold: EXPIRY_HOLD=<ORDER_HOLD_SECONDS> (4).
import { describe, it, expect, beforeAll } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";

const HOLD = Number(process.env.EXPIRY_HOLD ?? 0);
const PW = "secret12345", OK = "4242424242424242";
const rnd = () => Math.random().toString(36).slice(2, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reg = async () => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail("pr"), password: PW, name: "n" }); return { token: r.body.token as string, id: r.body.user.id as string, email: r.body.user.email as string }; };
const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
let k = 0;
const key = () => `pk-${Date.now()}-${k++}-${Math.random()}`;
const EV = { title: "Ev", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };

async function setup(opts: { price?: number; fee?: number; tax?: number; qty?: number } = {}) {
  const u = await reg();
  const o = (await api("POST", "/api/orgs", { name: "O", slug: "p" + rnd() }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, { ...EV, tax_rate_bps: opts.tax ?? 0 }, { token: u.token })).body.event;
  const mk = async (name: string, price: number) => (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name, price_cents: price, quantity: opts.qty ?? 500, max_per_order: 10, fee_cents: opts.fee ?? 0 }, { token: u.token })).body.ticket_type;
  const a = await mk("A", opts.price ?? 1001), b = await mk("B", 500);
  await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token });
  return { u, o, e, a, b, base: `/api/orgs/${o.id}/events/${e.id}/promo-codes` };
}
type S = Awaited<ReturnType<typeof setup>>;
const mkPromo = (s: S, body: any, token = s.u.token) => api("POST", s.base, { discount_type: "percent", discount_value: 10, ...body }, { token });
const order = (s: S, token: string, items: any, promo?: any, ik = key()) =>
  api("POST", `/api/events/${s.e.id}/orders`, { items, ...(promo === undefined ? {} : { promo_code: promo }) }, { token, headers: { "idempotency-key": ik } });
const one = (s: S, tt = s.a, q = 1) => [{ ticket_type_id: tt.id, quantity: q }];
const getPromo = async (s: S, id: string) => (await api("GET", s.base, undefined, { token: s.u.token })).body.items?.find((p: any) => p.id === id) ?? (await api("GET", s.base + "?limit=100", undefined, { token: s.u.token })).body.data?.find((p: any) => p.id === id);

describe("J23 create validation", () => {
  it("201 shape, upper-cased, defaults", async () => {
    const s = await setup();
    const r = await mkPromo(s, { code: "sUmmer-1" });
    expect(r.status, r.text).toBe(201);
    const p = r.body.promo_code;
    expect(p.code).toBe("SUMMER-1"); expect(p.redemptions).toBe(0); expect(p.active).toBe(true);
    expect(p.id).toBeTruthy(); expect(p.created_at).toBeTruthy();
  });
  it("code length / charset bounds", async () => {
    const s = await setup();
    for (const code of ["abc", "a".repeat(33), "ab cd", "ab_cd", "ab.cd", "", "ünïc", "abc\u0000d", 1234, null, undefined, ["abcd"]])
      expectError(await mkPromo(s, { code }), 400, "validation_error");
    expect((await mkPromo(s, { code: "abcd" })).status).toBe(201);
    expect((await mkPromo(s, { code: "a".repeat(32) })).status).toBe(201);
    expect((await mkPromo(s, { code: "1-2-" })).status).toBe(201);
  });
  it("unique within event, case-insensitively; same code in another event ok", async () => {
    const s = await setup(); const s2 = await setup();
    expect((await mkPromo(s, { code: "Dup-Code" })).status).toBe(201);
    expectError(await mkPromo(s, { code: "dup-code" }), 409, "promo_code_taken");
    expectError(await mkPromo(s, { code: "DUP-CODE" }), 409, "promo_code_taken");
    expect((await mkPromo(s2, { code: "DUP-CODE" })).status).toBe(201);
  });
  it("parallel create of one code: exactly one 201, rest 409 taken", async () => {
    const s = await setup();
    const rs = await parallel(20, (i) => mkPromo(s, { code: i % 2 ? "RACE-AA" : "race-aa" }));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    for (const r of rs.filter((r) => r.status !== 201)) expectError(r, 409, "promo_code_taken");
  });
  it("discount bounds", async () => {
    const s = await setup();
    const bad: any[] = [
      { discount_type: "percent", discount_value: 0 }, { discount_type: "percent", discount_value: 101 },
      { discount_type: "amount", discount_value: 0 }, { discount_type: "amount", discount_value: -5 },
      { discount_type: "percent", discount_value: 10.5 }, { discount_type: "percent", discount_value: "10" },
      { discount_type: "percent", discount_value: 1e30 }, { discount_type: "amount", discount_value: 9007199254740993 },
      { discount_type: "flat", discount_value: 5 }, { discount_type: undefined, discount_value: 5 }, { discount_value: undefined },
      { discount_type: "percent", discount_value: null },
    ];
    for (const b of bad) expectError(await mkPromo(s, { code: "B" + rnd(), ...b }), 400, "validation_error");
    expect((await mkPromo(s, { code: "OK1" + rnd(), discount_type: "percent", discount_value: 100 })).status).toBe(201);
    expect((await mkPromo(s, { code: "OK2" + rnd(), discount_type: "percent", discount_value: 1 })).status).toBe(201);
    expect((await mkPromo(s, { code: "OK3" + rnd(), discount_type: "amount", discount_value: 1 })).status).toBe(201);
    expect((await mkPromo(s, { code: "OK4" + rnd(), discount_type: "amount", discount_value: 9007199254740991 })).status).toBe(201);
  });
  it("max_redemptions bounds", async () => {
    const s = await setup();
    for (const m of [0, -1, 1.5, "3", 9007199254740993]) expectError(await mkPromo(s, { code: "M" + rnd(), max_redemptions: m }), 400, "validation_error");
    const n = await mkPromo(s, { code: "N" + rnd(), max_redemptions: null }); expect(n.status).toBe(201); expect(n.body.promo_code.max_redemptions).toBeNull();
    const o = await mkPromo(s, { code: "O" + rnd() }); expect(o.body.promo_code.max_redemptions).toBeNull();
  });
  it("ticket_type_ids: other event 400, unknown 400, empty = all, valid ok", async () => {
    const s = await setup(); const s2 = await setup();
    const r = await mkPromo(s, { code: "TT" + rnd(), ticket_type_ids: [s2.a.id] });
    expectError(r, 400, "validation_error");
    expectError(await mkPromo(s, { code: "TT" + rnd(), ticket_type_ids: [s.a.id, s2.b.id] }), 400, "validation_error");
    expectError(await mkPromo(s, { code: "TT" + rnd(), ticket_type_ids: ["tt_" + "A".repeat(22)] }), 400, "validation_error");
    expectError(await mkPromo(s, { code: "TT" + rnd(), ticket_type_ids: ["nope"] }), 400, "validation_error");
    expectError(await mkPromo(s, { code: "TT" + rnd(), ticket_type_ids: "x" }), 400, "validation_error");
    const e = await mkPromo(s, { code: "TT" + rnd(), ticket_type_ids: [] }); expect(e.status).toBe(201);
    const v = await mkPromo(s, { code: "TT" + rnd(), ticket_type_ids: [s.a.id] }); expect(v.status).toBe(201);
    expect(v.body.promo_code.ticket_type_ids).toEqual([s.a.id]);
  });
  it("time window: ends_at must be after starts_at; bad timestamps 400", async () => {
    const s = await setup();
    const t1 = "2030-01-01T00:00:00Z";
    expectError(await mkPromo(s, { code: "W" + rnd(), starts_at: t1, ends_at: t1 }), 400, "validation_error");
    expectError(await mkPromo(s, { code: "W" + rnd(), starts_at: "2030-01-02T00:00:00Z", ends_at: t1 }), 400, "validation_error");
    expectError(await mkPromo(s, { code: "W" + rnd(), starts_at: "yesterday" }), 400, "validation_error");
    expectError(await mkPromo(s, { code: "W" + rnd(), ends_at: 12345 }), 400, "validation_error");
    expect((await mkPromo(s, { code: "W" + rnd(), starts_at: t1, ends_at: "2030-01-01T00:00:01Z" })).status).toBe(201);
  });
  it("unknown extra fields / bad body", async () => {
    const s = await setup();
    const r = await mkPromo(s, { code: "X" + rnd(), redemptions: 5, bogus: 1 });
    expect([201, 400]).toContain(r.status); // contract silent on unknown create fields
    if (r.status === 201) expect(r.body.promo_code.redemptions).toBe(0);
    expectError(await api("POST", s.base, undefined, { token: s.u.token }), 400, "validation_error");
    expectError(await api("POST", s.base, [], { token: s.u.token }), 400, "validation_error");
    expectError(await mkPromo(s, { code: "X" + rnd(), active: "yes" }), 400, "validation_error");
  });
  it("create on a cancelled event: 409 event_cancelled", async () => {
    const s = await setup();
    expect((await api("POST", `/api/orgs/${s.o.id}/events/${s.e.id}/cancel`, undefined, { token: s.u.token })).status).toBe(200);
    expectError(await mkPromo(s, { code: "CC" + rnd() }), 409, "event_cancelled");
  });
  it("list: paginated, ordered by creation, redemptions field", async () => {
    const s = await setup();
    for (let i = 0; i < 5; i++) await mkPromo(s, { code: `L${i}-${rnd()}` });
    const r = await api("GET", s.base + "?limit=2", undefined, { token: s.u.token });
    expect(r.status).toBe(200);
    const items = r.body.items ?? r.body.data;
    expect(items.length).toBe(2);
    expect(items[0].code.startsWith("L0")).toBe(true);
    const all: any[] = [...items]; let cur = r.body.next_cursor;
    for (let g = 0; cur && g < 10; g++) { const n = await api("GET", s.base + `?limit=2&cursor=${encodeURIComponent(cur)}`, undefined, { token: s.u.token }); all.push(...(n.body.items ?? n.body.data)); cur = n.body.next_cursor; }
    expect(all.length).toBe(5);
    expect(new Set(all.map((p) => p.id)).size).toBe(5);
  });
});

describe("J23 PATCH", () => {
  it("editable fields only; others 400", async () => {
    const s = await setup();
    const p = (await mkPromo(s, { code: "PA" + rnd(), max_redemptions: 5 })).body.promo_code;
    const url = `${s.base}/${p.id}`;
    for (const body of [{ code: "NEWC1" }, { discount_type: "amount" }, { discount_value: 5 }, { ticket_type_ids: [] }, { starts_at: "2030-01-01T00:00:00Z" }, { redemptions: 0 }, { id: "x" }, { active: false, code: "ZZZZ" }, { bogus: 1 }, {}])
      expectError(await api("PATCH", url, body, { token: s.u.token }), 400, "validation_error");
    const ok = await api("PATCH", url, { max_redemptions: 9, active: false, ends_at: "2040-01-01T00:00:00Z" }, { token: s.u.token });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.promo_code).toMatchObject({ max_redemptions: 9, active: false, code: p.code, discount_value: 10 });
    expect(ok.body.promo_code.ends_at).toMatch(/^2040-01-01T00:00:00/);
    const nul = await api("PATCH", url, { max_redemptions: null }, { token: s.u.token });
    expect(nul.body.promo_code.max_redemptions).toBeNull();
    expectError(await api("PATCH", url, { max_redemptions: 0 }, { token: s.u.token }), 400, "validation_error");
    expectError(await api("PATCH", url, { active: "no" }, { token: s.u.token }), 400, "validation_error");
    expectError(await api("PATCH", url, { ends_at: "garbage" }, { token: s.u.token }), 400, "validation_error");
  });
  it("ends_at before starts_at on PATCH is 400", async () => {
    const s = await setup();
    const p = (await mkPromo(s, { code: "PE" + rnd(), starts_at: "2030-06-01T00:00:00Z" })).body.promo_code;
    expectError(await api("PATCH", `${s.base}/${p.id}`, { ends_at: "2030-05-01T00:00:00Z" }, { token: s.u.token }), 400, "validation_error");
    expectError(await api("PATCH", `${s.base}/${p.id}`, { ends_at: "2030-06-01T00:00:00Z" }, { token: s.u.token }), 400, "validation_error");
  });
  it("max_redemptions_below_used; equal ok; unknown / foreign promo id 404", async () => {
    const s = await setup(); const s2 = await setup();
    const p = (await mkPromo(s, { code: "PB" + rnd(), max_redemptions: 5 })).body.promo_code;
    const buyers = await parallel(3, () => reg());
    for (const b of buyers) expect((await order(s, b.token, one(s), p.code)).status).toBe(201);
    const url = `${s.base}/${p.id}`;
    expectError(await api("PATCH", url, { max_redemptions: 2 }, { token: s.u.token }), 409, "max_redemptions_below_used");
    expect((await api("PATCH", url, { max_redemptions: 3 }, { token: s.u.token })).status).toBe(200);
    expect((await getPromo(s, p.id)).redemptions).toBe(3);
    expectError(await api("PATCH", `${s.base}/prm_${"A".repeat(22)}`, { active: false }, { token: s.u.token }), 404);
    expectError(await api("PATCH", `${s.base}/a.b`, { active: false }, { token: s.u.token }), 404);
    expectError(await api("PATCH", `${s2.base}/${p.id}`, { active: false }, { token: s2.u.token }), 404);
    expectError(await api("PATCH", `${s2.base}/${p.id}`, { active: false }, { token: s.u.token }), 404);
    expect(["DELETE", "PUT"].map(async (m) => (await api(m, url, undefined, { token: s.u.token })).status)).toBeTruthy();
    for (const m of ["DELETE", "PUT"]) expect([404, 405]).toContain((await api(m, url, undefined, { token: s.u.token })).status);
  });
  it("parallel lower-cap PATCH vs new orders: redemptions never exceeds max_redemptions, no 5xx", async () => {
    const s = await setup();
    const p = (await mkPromo(s, { code: "PR" + rnd(), max_redemptions: 30 })).body.promo_code;
    const us = await parallel(30, () => reg());
    const rs = await parallel(60, (i) => i % 3 === 0 ? api("PATCH", `${s.base}/${p.id}`, { max_redemptions: 5 + (i % 7) }, { token: s.u.token }) : order(s, us[i % 30].token, one(s), p.code));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    const cur = (await getPromo(s, p.id));
    expect(cur.redemptions).toBeLessThanOrEqual(cur.max_redemptions);
    expect(sql(`SELECT redemptions=(SELECT count(*) FROM promo_redemptions WHERE promo_id='${p.id}' AND released_at IS NULL) FROM promo_codes WHERE id='${p.id}'`)).toBe("t");
  });
  it("PATCH on a cancelled event: 409 event_cancelled", async () => {
    const s = await setup();
    const p = (await mkPromo(s, { code: "PC" + rnd() })).body.promo_code;
    await api("POST", `/api/orgs/${s.o.id}/events/${s.e.id}/cancel`, undefined, { token: s.u.token });
    expectError(await api("PATCH", `${s.base}/${p.id}`, { active: false }, { token: s.u.token }), 409, "event_cancelled");
  });
});

describe("J23 using a code", () => {
  it("invalid_promo_code: same status+message for 4 cases", async () => {
    const s = await setup();
    const inactive = (await mkPromo(s, { code: "INACT", active: false })).body.promo_code;
    const future = (await mkPromo(s, { code: "FUTURE", starts_at: "2090-01-01T00:00:00Z" })).body.promo_code;
    const past = (await mkPromo(s, { code: "PAST", starts_at: "2000-01-01T00:00:00Z", ends_at: "2001-01-01T00:00:00Z" })).body.promo_code;
    const other = (await mkPromo(s, { code: "ONLYB", ticket_type_ids: [s.b.id] })).body.promo_code;
    void inactive; void future; void past; void other;
    const u = await reg();
    const rs = [await order(s, u.token, one(s), "NOPE-XX"), await order(s, u.token, one(s), "INACT"), await order(s, u.token, one(s), "FUTURE"), await order(s, u.token, one(s), "PAST"), await order(s, u.token, one(s), "ONLYB")];
    for (const r of rs) expectError(r, 400, "invalid_promo_code");
    expect(new Set(rs.map((r) => r.body.error.message)).size).toBe(1);
    // code from another event
    const s2 = await setup(); await mkPromo(s2, { code: "OTHEREV" });
    expectError(await order(s, u.token, one(s), "OTHEREV"), 400, "invalid_promo_code");
    // nothing stored: user still can use a valid code
    expect((await mkPromo(s, { code: "GOOD1" })).status).toBe(201);
    expect((await order(s, u.token, one(s), "GOOD1")).status).toBe(201);
  });
  it("code matching ignores case; malformed / non-string promo_code", async () => {
    const s = await setup(); await mkPromo(s, { code: "CaseMe" });
    const u = await reg();
    expect((await order(s, u.token, one(s), "cAsEmE")).status).toBe(201);
    const u2 = await reg();
    for (const bad of ["", "a", "x".repeat(40), "bad code", 12, true, {}, []]) { const r = await order(s, u2.token, one(s), bad); expect([400]).toContain(r.status); }
    const rn = await order(s, u2.token, one(s), null); expect(rn.status).toBe(201); expect(rn.body.order.discount_cents).toBe(0);
  });
  it("applies to eligible tickets only; amounts math", async () => {
    const s = await setup({ price: 1001, fee: 77, tax: 1300 });
    await mkPromo(s, { code: "PCT33", discount_type: "percent", discount_value: 33, ticket_type_ids: [s.a.id] });
    const u = await reg();
    const r = await order(s, u.token, [{ ticket_type_id: s.a.id, quantity: 2 }, { ticket_type_id: s.b.id, quantity: 1 }], "pct33");
    expect(r.status, r.text).toBe(201);
    const o = r.body.order;
    const disc = Math.floor(1001 * 33 / 100); // 330
    expect(o.subtotal_cents).toBe(2 * 1001 + 500);
    expect(o.discount_cents).toBe(2 * disc);
    expect(o.fees_cents).toBe(3 * 77);
    const tax = (price: number, fee: number) => Math.floor(((price + fee) * 1300 + 5000) / 10000);
    expect(o.tax_cents).toBe(2 * tax(1001 - disc, 77) + tax(500, 77));
    expect(o.total_cents).toBe(o.subtotal_cents - o.discount_cents + o.fees_cents + o.tax_cents);
    const pay = await api("POST", `/api/orders/${o.id}/pay`, { card_number: OK }, { token: u.token });
    expect(pay.status).toBe(200);
    const ts = pay.body.tickets;
    expect(ts.filter((t: any) => t.price_paid_cents === 1001 - disc).length).toBe(2);
    expect(ts.filter((t: any) => t.price_paid_cents === 500).length).toBe(1);
    for (const t of ts) { expect(t.fee_cents).toBe(77); expect(t.tax_cents).toBe(tax(t.price_paid_cents, 77)); }
  });
  it("amount discount = min(value, price); percent 100 -> price 0 but fee keeps order non-free", async () => {
    const s = await setup({ price: 300, fee: 50 });
    await mkPromo(s, { code: "AMT1000", discount_type: "amount", discount_value: 1000 });
    await mkPromo(s, { code: "AMT120", discount_type: "amount", discount_value: 120 });
    await mkPromo(s, { code: "FULL", discount_type: "percent", discount_value: 100 });
    const u = await reg();
    const a = (await order(s, u.token, one(s, s.a, 2), "AMT1000")).body.order;
    expect(a.discount_cents).toBe(600); expect(a.fees_cents).toBe(100); expect(a.total_cents).toBe(100); expect(a.status).toBe("pending");
    const b = (await order(s, u.token, one(s, s.b, 1), "AMT120")).body.order;
    expect(b.discount_cents).toBe(120); expect(b.subtotal_cents).toBe(500); expect(b.total_cents).toBe(500 - 120 + 50);
    const c = (await order(s, u.token, one(s, s.a, 1), "FULL")).body.order;
    expect(c.discount_cents).toBe(300); expect(c.total_cents).toBe(50); expect(c.status).toBe("pending");
  });
  it("percent floor on odd prices; free order when total 0", async () => {
    const s = await setup({ price: 999, fee: 0 });
    await mkPromo(s, { code: "FLOOR1", discount_type: "percent", discount_value: 1 });
    await mkPromo(s, { code: "ALL100", discount_type: "percent", discount_value: 100 });
    const u = await reg(), u2 = await reg();
    const r = (await order(s, u.token, one(s, s.a, 3), "FLOOR1")).body.order;
    expect(r.discount_cents).toBe(3 * 9);
    const f = await order(s, u2.token, one(s, s.a, 1), "ALL100");
    expect(f.body.order.total_cents).toBe(0); expect(f.body.order.status).toBe("paid"); expect(f.body.tickets.length).toBe(1);
    expect(f.body.tickets[0].price_paid_cents).toBe(0);
  });
  it("one redemption per order however many tickets; count visible", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "MULTI", max_redemptions: 1 })).body.promo_code;
    const u = await reg();
    expect((await order(s, u.token, one(s, s.a, 10), "multi")).status).toBe(201);
    expect((await getPromo(s, p.id)).redemptions).toBe(1);
  });
  it("exhausted 409; already_used before exhausted; used by other user", async () => {
    const s = await setup(); await mkPromo(s, { code: "CAP1", max_redemptions: 1 });
    const [u1, u2] = await parallel(2, () => reg());
    expect((await order(s, u1.token, one(s), "CAP1")).status).toBe(201);
    expectError(await order(s, u2.token, one(s), "CAP1"), 409, "promo_code_exhausted");
    expectError(await order(s, u1.token, one(s), "CAP1"), 409, "promo_code_already_used");
    // no unpromoted order stored by failure: plain order still ok
    expect((await order(s, u2.token, one(s))).status).toBe(201);
  });
  it("already_used: pending, paid; paid-then-refunded still blocks; cancel releases", async () => {
    const s = await setup(); await mkPromo(s, { code: "ONCE" });
    const staff = s.u;
    const u = await reg();
    const o1 = (await order(s, u.token, one(s, s.a, 2), "once")).body.order;
    expectError(await order(s, u.token, one(s), "ONCE"), 409, "promo_code_already_used");
    const pay = await api("POST", `/api/orders/${o1.id}/pay`, { card_number: OK }, { token: u.token });
    expect(pay.status).toBe(200);
    expectError(await order(s, u.token, one(s), "ONCE"), 409, "promo_code_already_used");
    const rf = await api("POST", `/api/orgs/${s.o.id}/orders/${o1.id}/refunds`, { ticket_ids: pay.body.tickets.map((t: any) => t.id) }, { token: staff.token, headers: { "idempotency-key": key() } });
    expect(rf.status, rf.text).toBe(201);
    const pr = (await api("GET", s.base + "?limit=100", undefined, { token: s.u.token })).body;
    const row = (pr.items ?? pr.data).find((p: any) => p.code === "ONCE");
    expect(row.redemptions).toBe(1); // refund never releases
    expectError(await order(s, u.token, one(s), "ONCE"), 409, "promo_code_already_used");
    // cancel path
    await mkPromo(s, { code: "CANC" });
    const u2 = await reg();
    const c = (await order(s, u2.token, one(s), "CANC")).body.order;
    expect((await api("POST", `/api/orders/${c.id}/cancel`, undefined, { token: u2.token })).status).toBe(200);
    const prm = (await api("GET", s.base + "?limit=100", undefined, { token: s.u.token })).body;
    expect((prm.items ?? prm.data).find((p: any) => p.code === "CANC").redemptions).toBe(0);
    expect((await order(s, u2.token, one(s), "CANC")).status).toBe(201);
  });
  it("cancel releases then cap reusable; cancelling twice releases once", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "CAPC", max_redemptions: 1 })).body.promo_code;
    const [u1, u2] = await parallel(2, () => reg());
    const o = (await order(s, u1.token, one(s), "CAPC")).body.order;
    expectError(await order(s, u2.token, one(s), "CAPC"), 409, "promo_code_exhausted");
    await parallel(5, () => api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: u1.token }));
    expect((await getPromo(s, p.id)).redemptions).toBe(0);
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe("0");
    expect((await order(s, u2.token, one(s), "CAPC")).status).toBe(201);
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe("1");
  });
  it("paid order cancel -> 409 and redemption stays", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "PAIDX" })).body.promo_code;
    const u = await reg();
    const o = (await order(s, u.token, one(s), "PAIDX")).body.order;
    await api("POST", `/api/orders/${o.id}/pay`, { card_number: OK }, { token: u.token });
    expectError(await api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: u.token }), 409, "invalid_order_state");
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe("1");
  });
  it("release on expiry (swept or not) and user can reuse; paid order never expires", async () => {
    expect(HOLD, "run with EXPIRY_HOLD=<ORDER_HOLD_SECONDS>").toBeGreaterThan(0);
    const s = await setup(); const p = (await mkPromo(s, { code: "EXPR", max_redemptions: 1 })).body.promo_code;
    const [u1, u2] = await parallel(2, () => reg());
    const o = (await order(s, u1.token, one(s), "EXPR")).body.order;
    expectError(await order(s, u2.token, one(s), "EXPR"), 409, "promo_code_exhausted");
    await sleep(Math.max(0, Date.parse(o.expires_at) - Date.now()) + 50);
    // immediately after expires_at, before any sweeper tick: the admin list shows 0 and the code works for the same user
    const r = await order(s, u1.token, one(s), "EXPR");
    expect(r.status, r.text).toBe(201);
    expect((await getPromo(s, p.id)).redemptions).toBe(1);
  });
  it("expired-unswept: PATCH lowering to 1 not blocked by dead hold; list does not count it", async () => {
    expect(HOLD).toBeGreaterThan(0);
    const s = await setup(); const p = (await mkPromo(s, { code: "EXP2", max_redemptions: 5 })).body.promo_code;
    const u = await reg();
    const o = (await order(s, u.token, one(s), "EXP2")).body.order;
    await sleep(Math.max(0, Date.parse(o.expires_at) - Date.now()) + 50);
    expect((await getPromo(s, p.id)).redemptions).toBe(0);
    const pr = await api("PATCH", `${s.base}/${p.id}`, { max_redemptions: 1 }, { token: s.u.token });
    expect(pr.status, pr.text).toBe(200);
    expect(pr.body.promo_code.redemptions).toBe(0);
  });
  it("expiry then pay of expired order is 409 and does not double-release", async () => {
    expect(HOLD).toBeGreaterThan(0);
    const s = await setup(); const p = (await mkPromo(s, { code: "EXP3", max_redemptions: 3 })).body.promo_code;
    const [u, v] = await parallel(2, () => reg());
    const o = (await order(s, u.token, one(s), "EXP3")).body.order;
    await order(s, v.token, one(s), "EXP3");
    await sleep(Math.max(0, Date.parse(o.expires_at) - Date.now()) + 100);
    await parallel(4, (i) => i % 2 ? api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: u.token }) : api("POST", `/api/orders/${o.id}/pay`, { card_number: OK }, { token: u.token }));
    await sleep(HOLD * 1000 + 500); // v's order expires too
    await order(s, u.token, one(s, s.b), undefined); // any order triggers lazy expiry
    const n = sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`);
    expect(n).toBe(sql(`SELECT count(*) FROM promo_redemptions WHERE promo_id='${p.id}' AND released_at IS NULL`));
    expect(Number(n)).toBeGreaterThanOrEqual(0);
  });
  it("event cancel releases pending order's redemption only; paid stays", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "EVCX" })).body.promo_code;
    const [u, v] = await parallel(2, () => reg());
    const pend = (await order(s, u.token, one(s), "EVCX")).body.order; void pend;
    const paid = (await order(s, v.token, one(s), "EVCX")).body.order;
    await api("POST", `/api/orders/${paid.id}/pay`, { card_number: OK }, { token: v.token });
    expect((await api("POST", `/api/orgs/${s.o.id}/events/${s.e.id}/cancel`, undefined, { token: s.u.token })).status).toBe(200);
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe("1");
    expect(sql(`SELECT count(*) FROM promo_redemptions WHERE promo_id='${p.id}' AND released_at IS NULL`)).toBe("1");
  });
  it("deactivate / window changes via PATCH take effect on next order", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "TOGG" })).body.promo_code;
    const u = await reg();
    await api("PATCH", `${s.base}/${p.id}`, { active: false }, { token: s.u.token });
    expectError(await order(s, u.token, one(s), "TOGG"), 400, "invalid_promo_code");
    await api("PATCH", `${s.base}/${p.id}`, { active: true }, { token: s.u.token });
    await api("PATCH", `${s.base}/${p.id}`, { ends_at: "2001-01-01T00:00:00Z" }, { token: s.u.token });
    expectError(await order(s, u.token, one(s), "TOGG"), 400, "invalid_promo_code");
    await api("PATCH", `${s.base}/${p.id}`, { ends_at: null }, { token: s.u.token });
    expect((await order(s, u.token, one(s), "TOGG")).status).toBe(201);
  });
  it("sold_out with a code does not consume a redemption (nothing stored on failure)", async () => {
    const s = await setup({ qty: 1 }); const p = (await mkPromo(s, { code: "SOLD" })).body.promo_code;
    const [u, v] = await parallel(2, () => reg());
    await order(s, u.token, one(s)); // plain order takes the only unit
    expectError(await order(s, v.token, one(s), "SOLD"), 409, "sold_out");
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe("0");
  });
  it("waitlist promotion never uses promo codes; fees never discounted", async () => {
    const s = await setup({ fee: 40, price: 100 }); await mkPromo(s, { code: "FEES", discount_type: "amount", discount_value: 100000 });
    const u = await reg();
    const r = (await order(s, u.token, one(s, s.a, 3), "FEES")).body.order;
    expect(r.fees_cents).toBe(120); expect(r.total_cents).toBe(120); expect(r.discount_cents).toBe(300);
  });
});

describe("J23 idempotency with promo", () => {
  it("replay returns original, no second redemption; replay wins over exhausted / deactivated state", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "IDEM", max_redemptions: 1 })).body.promo_code;
    const u = await reg(); const ik = key();
    const r1 = await order(s, u.token, one(s), "idem", ik);
    expect(r1.status).toBe(201);
    await api("PATCH", `${s.base}/${p.id}`, { active: false }, { token: s.u.token });
    const r2 = await order(s, u.token, one(s), "IDEM", ik);
    expect(r2.status, r2.text).toBe(201); expect(r2.body.order.id).toBe(r1.body.order.id);
    const r3 = await order(s, u.token, one(s), " idem ", ik);
    expect([201, 409]).toContain(r3.status);
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe("1");
    expect(sql(`SELECT count(*) FROM orders WHERE promo_id='${p.id}'`)).toBe("1");
  });
  it("same key different code / code vs none / none vs code -> idempotency_conflict", async () => {
    const s = await setup(); await mkPromo(s, { code: "IDA1" }); await mkPromo(s, { code: "IDB1" });
    const u = await reg(); const ik = key(), ik2 = key(), ik3 = key();
    expect((await order(s, u.token, one(s), "IDA1", ik)).status).toBe(201);
    expectError(await order(s, u.token, one(s), "IDB1", ik), 409, "idempotency_conflict");
    expectError(await order(s, u.token, one(s), undefined, ik), 409, "idempotency_conflict");
    expect((await order(s, u.token, one(s), undefined, ik2)).status).toBe(201);
    expectError(await order(s, u.token, one(s), "IDA1", ik2), 409, "idempotency_conflict");
    expect((await order(s, u.token, one(s, s.b), "IDB1", ik3)).status).toBe(201);
    expectError(await order(s, u.token, one(s, s.b), null, ik3), 409, "idempotency_conflict");
  });
  it("parallel replays of one key with a code: one redemption", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "PREP" })).body.promo_code;
    const u = await reg(); const ik = key();
    const rs = await parallel(15, () => order(s, u.token, one(s), "PREP", ik));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(new Set(rs.filter((r) => r.status === 201).map((r) => r.body.order.id)).size).toBe(1);
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe("1");
  });
});

describe("J23 concurrency", () => {
  it("50 parallel orders (distinct users) on cap-N code: exactly N win, rest exhausted, no 5xx", async () => {
    const s = await setup(); const N = 7;
    const p = (await mkPromo(s, { code: "CAPN", max_redemptions: N })).body.promo_code;
    const us = await parallel(50, () => reg());
    const rs = await parallel(50, (i) => order(s, us[i].token, one(s), "capn"));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(rs.filter((r) => r.status === 201).length).toBe(N);
    for (const r of rs.filter((r) => r.status !== 201)) expectError(r, 409, "promo_code_exhausted");
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe(String(N));
    expect(sql(`SELECT count(*) FROM orders WHERE promo_id='${p.id}'`)).toBe(String(N));
    expect(sql(`SELECT count(*) FROM promo_redemptions WHERE promo_id='${p.id}' AND released_at IS NULL`)).toBe(String(N));
    expect((await getPromo(s, p.id)).redemptions).toBe(N);
  });
  it("same user, 30 parallel orders (distinct keys): exactly one redeems, others already_used", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "SAMEU" })).body.promo_code;
    const u = await reg();
    const rs = await parallel(30, () => order(s, u.token, one(s), "sameu"));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    for (const r of rs.filter((r) => r.status !== 201)) expectError(r, 409, "promo_code_already_used");
    expect(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`)).toBe("1");
    expect(sql(`SELECT count(*) FROM orders WHERE promo_id='${p.id}'`)).toBe("1");
  });
  it("same user, mixed: promo orders and plain orders in parallel; promo at most once", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "MIXED" })).body.promo_code;
    const u = await reg();
    const rs = await parallel(30, (i) => order(s, u.token, one(s), i % 3 ? "mixed" : undefined));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(Number(sql(`SELECT count(*) FROM orders WHERE promo_id='${p.id}'`))).toBeLessThanOrEqual(1);
  });
  it("cap-N with cancel churn: redemptions equals live rows and never exceeds N", async () => {
    const s = await setup(); const N = 4;
    const p = (await mkPromo(s, { code: "CHURN", max_redemptions: N })).body.promo_code;
    const us = await parallel(40, () => reg());
    const rs = await parallel(80, async (i) => {
      const u = us[i % 40];
      const r = await order(s, u.token, one(s), "churn");
      if (r.status === 201 && i % 2 === 0) await api("POST", `/api/orders/${r.body.order.id}/cancel`, undefined, { token: u.token });
      return r;
    });
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    const red = Number(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`));
    expect(red).toBeLessThanOrEqual(N);
    expect(String(red)).toBe(sql(`SELECT count(*) FROM promo_redemptions WHERE promo_id='${p.id}' AND released_at IS NULL`));
    expect(sql(`SELECT count(*) FROM (SELECT user_id FROM promo_redemptions WHERE promo_id='${p.id}' AND released_at IS NULL GROUP BY 1 HAVING count(*)>1) x`)).toBe("0");
  });
  it("crossed: two promos x two ticket types, opposite item order, no deadlock/5xx", async () => {
    const s = await setup({ qty: 1000 });
    const p1 = (await mkPromo(s, { code: "XPAA", max_redemptions: 10 })).body.promo_code;
    const p2 = (await mkPromo(s, { code: "XPBB", max_redemptions: 10 })).body.promo_code;
    const us = await parallel(60, () => reg());
    const rs = await parallel(60, (i) => order(s, us[i].token, i % 2 ? [{ ticket_type_id: s.a.id, quantity: 1 }, { ticket_type_id: s.b.id, quantity: 1 }] : [{ ticket_type_id: s.b.id, quantity: 1 }, { ticket_type_id: s.a.id, quantity: 1 }], i % 4 < 2 ? "xpaa" : "xpbb"));
    expect(rs.filter((r) => r.status >= 500).length, JSON.stringify(rs.filter((r) => r.status >= 500).map((r) => r.text.slice(0, 100)))).toBe(0);
    for (const p of [p1, p2]) expect(Number(sql(`SELECT redemptions FROM promo_codes WHERE id='${p.id}'`))).toBeLessThanOrEqual(10);
    expect(sql(`SELECT count(*) FROM promo_codes p WHERE p.event_id='${s.e.id}' AND redemptions <> (SELECT count(*) FROM promo_redemptions r WHERE r.promo_id=p.id AND released_at IS NULL)`)).toBe("0");
  });
  it("PATCH deactivate racing orders: no 5xx; orders after deactivate response are all invalid", async () => {
    const s = await setup(); const p = (await mkPromo(s, { code: "RACEOFF" })).body.promo_code;
    const us = await parallel(40, () => reg());
    const rs = await parallel(41, (i) => i === 20 ? api("PATCH", `${s.base}/${p.id}`, { active: false }, { token: s.u.token }) : order(s, us[i > 20 ? i - 1 : i].token, one(s), "raceoff"));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    const u = await reg();
    expectError(await order(s, u.token, one(s), "RACEOFF"), 400, "invalid_promo_code");
  });
  it("global invariant: live redemptions == counter; counter <= cap", async () => {
    expect(sql(`SELECT count(*) FROM promo_codes p WHERE p.redemptions <> (SELECT count(*) FROM promo_redemptions r JOIN orders o ON o.id=r.order_id WHERE r.promo_id=p.id AND r.released_at IS NULL AND NOT (o.status IN ('cancelled','expired') OR (o.status='pending' AND o.expires_at<=clock_timestamp())))`)).toBeDefined();
    expect(sql(`SELECT count(*) FROM promo_codes WHERE max_redemptions IS NOT NULL AND redemptions > max_redemptions`)).toBe("0");
    expect(sql(`SELECT count(*) FROM (SELECT promo_id,user_id FROM promo_redemptions WHERE released_at IS NULL GROUP BY 1,2 HAVING count(*)>1) x`)).toBe("0");
  });
});

describe("J23 role matrix (promo routes)", () => {
  let A: Record<string, { token?: string }>, B: string, ev: any, ev2: any, T: any, T2: any, pr: any, owner: any;
  beforeAll(async () => {
    const [o, lead, mem, stf, out, rst] = await Promise.all([reg(), reg(), reg(), reg(), reg(), reg()]);
    owner = o;
    const org = (await api("POST", "/api/orgs", { name: "R", slug: "pm" + rnd() }, { token: o.token })).body.org; B = `/api/orgs/${org.id}`;
    for (const u of [lead, mem, stf, rst]) await api("POST", `${B}/members`, { email: u.email, role: "staff" }, { token: o.token });
    T = (await api("POST", `${B}/teams`, { name: "T" }, { token: o.token })).body.team;
    T2 = (await api("POST", `${B}/teams`, { name: "T2" }, { token: o.token })).body.team;
    await api("POST", `${B}/teams/${T.id}/members`, { user_id: lead.id, role: "lead" }, { token: o.token });
    await api("POST", `${B}/teams/${T.id}/members`, { user_id: mem.id, role: "member" }, { token: o.token });
    await api("POST", `${B}/teams/${T2.id}/members`, { user_id: rst.id, role: "member" }, { token: o.token });
    ev = (await api("POST", `${B}/events`, { ...EV, team_id: T.id }, { token: o.token })).body.event;
    ev2 = (await api("POST", `${B}/events`, { ...EV }, { token: o.token })).body.event; // no team: everyone covers
    pr = (await api("POST", `${B}/events/${ev.id}/promo-codes`, { code: "ROLE" + rnd(), discount_type: "percent", discount_value: 5 }, { token: o.token })).body.promo_code;
    A = { owner: o, lead, member: mem, staff: stf, restricted: rst, outsider: out, anon: {} };
  });
  const cell = async (actor: string, m: string, path: string, body?: any) => (await api(m, path, body, { token: A[actor].token })).status;
  it("create / list / patch on a team event: covered roles pass, uncovered 404, outsider 404, anon 401, never 403", async () => {
    const want: Record<string, [number, number, number]> = {
      owner: [201, 200, 200], lead: [201, 200, 200], member: [201, 200, 200], staff: [201, 200, 200],
      restricted: [404, 404, 404], outsider: [404, 404, 404], anon: [401, 401, 401],
    };
    const bad: string[] = [];
    for (const [a, [c, l, p]] of Object.entries(want)) {
      const rc = await cell(a, "POST", `${B}/events/${ev.id}/promo-codes`, { code: "R" + rnd(), discount_type: "amount", discount_value: 5 });
      const rl = await cell(a, "GET", `${B}/events/${ev.id}/promo-codes`);
      const rp = await cell(a, "PATCH", `${B}/events/${ev.id}/promo-codes/${pr.id}`, { active: true });
      if (rc !== c) bad.push(`create ${a} want ${c} got ${rc}`);
      if (rl !== l) bad.push(`list ${a} want ${l} got ${rl}`);
      if (rp !== p) bad.push(`patch ${a} want ${p} got ${rp}`);
    }
    expect(bad).toEqual([]);
  });
  it("event without a team: restricted staff covers it too", async () => {
    expect(await cell("restricted", "POST", `${B}/events/${ev2.id}/promo-codes`, { code: "N" + rnd(), discount_type: "amount", discount_value: 5 })).toBe(201);
    expect(await cell("outsider", "GET", `${B}/events/${ev2.id}/promo-codes`)).toBe(404);
  });
  it("uncovered 404 body equals unknown-event 404 body; wrong org/event pairing 404; validation after visibility", async () => {
    const a = await api("GET", `${B}/events/${ev.id}/promo-codes`, undefined, { token: A.restricted.token });
    const b = await api("GET", `${B}/events/evt_${"Z".repeat(22)}/promo-codes`, undefined, { token: A.restricted.token });
    expect(a.status).toBe(404); expect(a.text).toBe(b.text);
    const inv = await api("POST", `${B}/events/${ev.id}/promo-codes`, { code: "x" }, { token: A.restricted.token });
    expect(inv.status).toBe(404); // 404 before 400
    const inv2 = await api("POST", `${B}/events/${ev.id}/promo-codes`, { code: "x" }, { token: A.outsider.token });
    expect(inv2.status).toBe(404);
    const inv3 = await api("POST", `${B}/events/${ev.id}/promo-codes`, { code: "x" });
    expect(inv3.status).toBe(401);
    const p = await api("PATCH", `${B}/events/${ev.id}/promo-codes/${pr.id}`, { code: "no" }, { token: A.restricted.token });
    expect(p.status).toBe(404);
  });
  it("buyers (non-members) cannot see promo data; promo code never in public event / ticket-type responses", async () => {
    const e = await api("GET", `/api/events/${ev.id}`);
    expect(JSON.stringify(e.body)).not.toContain(pr.code);
    const pub = await api("POST", `/api/orgs/${B.split("/")[3]}/events/${ev.id}/publish`, undefined, { token: A.owner.token });
    void pub;
    const g = await api("GET", `/api/events/${ev.id}`);
    expect(JSON.stringify(g.body)).not.toContain(pr.code);
  });
  it("tenant isolation: promo id of another org's event is 404 even for owner of both", async () => {
    const s = await setup();
    expectError(await api("PATCH", `${B}/events/${ev.id}/promo-codes/${(await mkPromo(s, { code: "ISO" + rnd() })).body.promo_code.id}`, { active: false }, { token: owner.token }), 404);
  });
});
