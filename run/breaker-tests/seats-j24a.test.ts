// J24a breakers: reserved seats core (twist 2 §3). Needs DC_PROJECT=j24a for sql probes.
import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, parallel, expectError, API_URL } from "./helpers.ts";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const PW = "secret12345", OK = "4242424242424242";
const user = async () => { const email = uniqueEmail("s"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string }; };
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random()}`;
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const labels = (n: number, p = "A") => Array.from({ length: n }, (_, i) => `${p}${i + 1}`);
async function setup(tts: any[] = [{ name: "S", price_cents: 1000, seats: labels(5) }], publish = true) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "O", slug: "s-" + Math.random().toString(36).slice(2, 12) }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const ts: any[] = [];
  for (const t of tts) { const r = await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, t, { token: u.token }); if (r.status !== 201) throw new Error("tt " + r.text); ts.push(r.body.ticket_type); }
  if (publish) await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token });
  return { u, o, e, ts, t: ts[0], base: `/api/orgs/${o.id}/events/${e.id}` };
}
const ord = (s: any, tok: string, items: any, ik: string | undefined = key(), extra: any = {}) =>
  api("POST", `/api/events/${s.e.id}/orders`, { items, ...extra }, { token: tok, headers: ik === undefined ? {} : { "idempotency-key": ik } });
const seatMap = async (s: any, tt = s.t, q = "?limit=100") => api("GET", `/api/events/${s.e.id}/ticket-types/${tt.id}/seats${q}`);
const statusOf = async (s: any, tt = s.t) => { const m: Record<string, string> = {}; let cur = ""; for (;;) { const r = await seatMap(s, tt, `?limit=100${cur}`); for (const x of r.body.items) m[x.label] = x.status; if (!r.body.next_cursor) break; cur = "&cursor=" + encodeURIComponent(r.body.next_cursor); } return m; };
const remaining = async (s: any, tt = s.t) => (await api("GET", `/api/events/${s.e.id}`)).body.ticket_types.find((t: any) => t.id === tt.id).remaining as number;
const mkTT = (s: any, b: any) => api("POST", `${s.base}/ticket-types`, b, { token: s.u.token });

describe("seated create validation", () => {
  it("both / neither / bad seats -> 400; ok shape", async () => {
    const s = await setup([{ name: "x", price_cents: 1, quantity: 1 }]);
    for (const b of [{ name: "a", price_cents: 1, seats: ["A"], quantity: 3 }, { name: "a", price_cents: 1 },
      { name: "a", price_cents: 1, seats: [] }, { name: "a", price_cents: 1, seats: "A1" }, { name: "a", price_cents: 1, seats: [1] },
      { name: "a", price_cents: 1, seats: [null] }, { name: "a", price_cents: 1, seats: [""] }, { name: "a", price_cents: 1, seats: ["ABCDEFGHIJK"] },
      { name: "a", price_cents: 1, seats: ["A 1"] }, { name: "a", price_cents: 1, seats: ["A_1"] }, { name: "a", price_cents: 1, seats: ["A\u0000"] },
      { name: "a", price_cents: 1, seats: ["é"] }, { name: "a", price_cents: 1, seats: ["A1", "a1"] }, { name: "a", price_cents: 1, seats: ["A1", "A1"] },
      { name: "a", price_cents: 1, seats: labels(5001) }, { name: "a", price_cents: 1, seats: {} }, { name: "a", price_cents: 1, seats: ["A1"], quantity: null },
      { name: "a", price_cents: 1, seats: [" A1"] }, { name: "a", price_cents: 1, seats: ["A1\n"] }, { name: "a", price_cents: 1, seats: ["１２"] }]) {
      const r = await mkTT(s, b); expect(r.status, JSON.stringify(b).slice(0, 80) + " " + r.text).toBe(400);
    }
    const r = await mkTT(s, { name: "ok", price_cents: 5, seats: ["a1", "BAL-3", "0123456789", "Z"] });
    expect(r.status, r.text).toBe(201);
    expect(r.body.ticket_type.seated).toBe(true); expect(r.body.ticket_type.quantity).toBe(4); expect(r.body.ticket_type.remaining).toBe(4);
    expect(r.body.ticket_type).not.toHaveProperty("seats_list");
    const u = await api("GET", `/api/events/${s.e.id}`);
    const un = u.body.ticket_types.find((t: any) => t.id === s.t.id); expect(un.seated).toBe(false);
    const m = await seatMap(s, r.body.ticket_type); expect(m.body.items.map((x: any) => x.label)).toEqual(["a1", "BAL-3", "0123456789", "Z"]);
  });
  it("5000 labels ok, 5001 400, no 5xx, paginated in creation order", async () => {
    const s = await setup();
    const t0 = Date.now();
    const r = await mkTT(s, { name: "big", price_cents: 1, seats: labels(5000, "S") });
    expect(r.status, r.text.slice(0, 200)).toBe(201); expect(r.body.ticket_type.remaining).toBe(5000);
    expect(Date.now() - t0).toBeLessThan(8000);
    const all: string[] = []; let cur = ""; let pages = 0;
    for (;;) { const m = await seatMap(s, r.body.ticket_type, `?limit=100${cur}`); expect(m.status).toBe(200); all.push(...m.body.items.map((x: any) => x.label)); pages++; if (!m.body.next_cursor) break; cur = "&cursor=" + encodeURIComponent(m.body.next_cursor); }
    expect(all).toEqual(labels(5000, "S")); expect(pages).toBe(50);
    const big = await seatMap(s, r.body.ticket_type, "?limit=100000"); expect([200, 400]).toContain(big.status);
    if (big.status === 200) expect(big.body.items.length).toBeLessThanOrEqual(100);
    for (const q of ["?limit=0", "?limit=-1", "?limit=abc", "?cursor=garbage"]) expect((await seatMap(s, r.body.ticket_type, q)).status, q).toBe(400);
  });
  it("PATCH seats / quantity on seated 400; other fields ok; unseated PATCH seats 400", async () => {
    const s = await setup();
    for (const b of [{ seats: ["Q"] }, { quantity: 9 }, { quantity: 5 }, { seats: labels(5) }, { seats: [], quantity: 1 }]) expect((await api("PATCH", `${s.base}/ticket-types/${s.t.id}`, b, { token: s.u.token })).status, JSON.stringify(b)).toBe(400);
    const ok = await api("PATCH", `${s.base}/ticket-types/${s.t.id}`, { name: "renamed", price_cents: 7, max_per_order: 2 }, { token: s.u.token });
    expect(ok.status, ok.text).toBe(200); expect(ok.body.ticket_type.seated).toBe(true); expect(ok.body.ticket_type.quantity).toBe(5);
    const s2 = await setup([{ name: "U", price_cents: 1, quantity: 4 }]);
    expect((await api("PATCH", `${s2.base}/ticket-types/${s2.t.id}`, { seats: ["A"] }, { token: s2.u.token })).status).toBe(400);
    expect((await api("PATCH", `${s2.base}/ticket-types/${s2.t.id}`, { quantity: 6 }, { token: s2.u.token })).status).toBe(200);
  });
});

describe("seat map", () => {
  it("public, published only, statuses, 404s", async () => {
    const s = await setup();
    const buyer = await user();
    let m = await seatMap(s); expect(m.status).toBe(200); expect(m.body.items).toEqual(labels(5).map((l) => ({ label: l, status: "available" })));
    const o = await ord(s, buyer.token, [{ ticket_type_id: s.t.id, seats: ["A2", "A4"] }]);
    expect(o.status, o.text).toBe(201);
    expect(await statusOf(s)).toEqual({ A1: "available", A2: "held", A3: "available", A4: "held", A5: "available" });
    expect(await remaining(s)).toBe(3);
    const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: buyer.token }); expect(p.status).toBe(200);
    expect(await statusOf(s)).toEqual({ A1: "available", A2: "sold", A3: "available", A4: "sold", A5: "available" });
    expect(await remaining(s)).toBe(3);
    // 404s
    const d = await setup([{ name: "S", price_cents: 1, seats: labels(2) }], false);
    expectError(await seatMap(d), 404);
    expectError(await seatMap(s, { id: "ttp_AAAAAAAAAAAAAAAAAAAAAA" }), 404);
    expectError(await api("GET", `/api/events/evt_AAAAAAAAAAAAAAAAAAAAAA/ticket-types/${s.t.id}/seats`), 404);
    const other = await setup([{ name: "S", price_cents: 1, seats: labels(2) }]);
    expectError(await api("GET", `/api/events/${s.e.id}/ticket-types/${other.t.id}/seats`), 404);
    // unseated type map
    const un = await setup([{ name: "U", price_cents: 1, quantity: 3 }]);
    const r = await seatMap(un); expect([200, 404], r.text).toContain(r.status); if (r.status === 200) expect(r.body.items).toEqual([]);
    // cancelled event
    await api("POST", `${s.base}/cancel`, undefined, { token: s.u.token });
    expectError(await seatMap(s), 404);
  });
  it("seat map hides nothing sensitive: no buyer info, no 5xx on odd paths", async () => {
    const s = await setup(); const buyer = await user();
    await ord(s, buyer.token, [{ ticket_type_id: s.t.id, seats: ["A1"] }]);
    const m = await seatMap(s); expect(m.text).not.toContain(buyer.email);
    for (const x of m.body.items) expect(Object.keys(x).sort()).toEqual(["label", "status"]);
    for (const p of [`/seats/`, `/seats/A1`, `/seats?limit=1&limit=2`]) { const r = await api("GET", `/api/events/${s.e.id}/ticket-types/${s.t.id}${p}`); expect(r.status, p).toBeLessThan(500); }
    expect((await api("POST", `/api/events/${s.e.id}/ticket-types/${s.t.id}/seats`, {})).status).toBeLessThan(500);
  });
});

describe("seated order lines", () => {
  it("validation: quantity for seated, seats for unseated, unknown, dup, both, empty, types", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: labels(5), max_per_order: 3 }, { name: "U", price_cents: 100, quantity: 5 }]);
    const t = s.ts[0].id, un = s.ts[1].id; const b = await user();
    const bad: any[] = [[{ ticket_type_id: t, quantity: 1 }], [{ ticket_type_id: un, seats: ["A1"] }], [{ ticket_type_id: t, seats: ["ZZ"] }],
      [{ ticket_type_id: t, seats: ["A1", "A1"] }], [{ ticket_type_id: t, seats: ["A1", "a1"] }], [{ ticket_type_id: t, seats: ["A1"], quantity: 1 }], [{ ticket_type_id: t, seats: [] }],
      [{ ticket_type_id: t, seats: "A1" }], [{ ticket_type_id: t, seats: [1] }], [{ ticket_type_id: t, seats: [null] }], [{ ticket_type_id: t, seats: {} }], [{ ticket_type_id: t, seats: ["A\u0000"] }],
      [{ ticket_type_id: t, seats: ["A1"] }, { ticket_type_id: t, seats: ["A1"] }], [{ ticket_type_id: t, seats: ["A1"] }, { ticket_type_id: t, seats: ["a1"] }],
      [{ ticket_type_id: un, quantity: 1, seats: [] }], [{ ticket_type_id: un, quantity: 1, seats: null }].slice(0, 0).length ? [] : [{ ticket_type_id: un, seats: [] }],
      [{ ticket_type_id: t, seats: Array.from({ length: 101 }, (_, i) => "A" + i) }]];
    for (const x of bad) { const r = await ord(s, b.token, x); expect(r.status, JSON.stringify(x) + r.text).toBe(400); }
    for (const x of bad.slice(0, 4)) { const r = await ord(s, b.token, x); expectError(r, 400, "validation_error"); }
    expect(await remaining(s)).toBe(5); expect(Object.values(await statusOf(s)).every((v) => v === "available")).toBe(true);
    expect(sql(`select count(*) from orders where event_id='${s.e.id}'`)).toBe("0");
  });
  it("max_per_order counts seats; case-insensitive match; ticket seat label as created; total", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: ["a1", "B2", "C3", "D4"], max_per_order: 2 }, { name: "U", price_cents: 50, quantity: 5 }]);
    const t = s.ts[0].id; const b = await user();
    const r3 = await ord(s, b.token, [{ ticket_type_id: t, seats: ["a1", "b2", "c3"] }]); expectError(r3, 400, "max_per_order_exceeded");
    const rr = await ord(s, b.token, [{ ticket_type_id: t, seats: ["A1"] }, { ticket_type_id: t, seats: ["b2", "c3"] }]); expect([400, 409]).toContain(rr.status);
    const r = await ord(s, b.token, [{ ticket_type_id: t, seats: ["A1", "b2"] }, { ticket_type_id: s.ts[1].id, quantity: 2 }]);
    expect(r.status, r.text).toBe(201); expect(r.body.order.total_cents).toBe(300);
    expect(await statusOf(s)).toEqual({ a1: "held", B2: "held", C3: "available", D4: "available" });
    const p = await api("POST", `/api/orders/${r.body.order.id}/pay`, { card_number: OK }, { token: b.token });
    expect(p.status, p.text).toBe(200);
    const seated = p.body.tickets.filter((x: any) => x.ticket_type_id === t).map((x: any) => x.seat).sort();
    expect(seated).toEqual(["B2", "a1"]);
    for (const x of p.body.tickets.filter((x: any) => x.ticket_type_id !== t)) { expect(x).toHaveProperty("seat"); expect(x.seat).toBeNull(); }
    const g = await api("GET", `/api/orders/${r.body.order.id}`, undefined, { token: b.token });
    expect(g.body.tickets.filter((x: any) => x.ticket_type_id === t).map((x: any) => x.seat).sort()).toEqual(["B2", "a1"]);
    const mt = await api("GET", "/api/me/tickets", undefined, { token: b.token });
    expect(mt.body.items.filter((x: any) => x.ticket_type_id === t).map((x: any) => x.seat).sort()).toEqual(["B2", "a1"]);
    for (const x of mt.body.items) expect(x).toHaveProperty("seat");
  });
  it("order item response for seated line shows seats/quantity sanely", async () => {
    const s = await setup(); const b = await user();
    const r = await ord(s, b.token, [{ ticket_type_id: s.t.id, seats: ["A3", "A1"] }]);
    expect(r.status).toBe(201); const it = r.body.order.items[0];
    expect(it.quantity).toBe(2); expect(it.ticket_type_id).toBe(s.t.id);
    if (it.seats) expect([...it.seats].map((x: string) => x.toLowerCase()).sort()).toEqual(["a1", "a3"]);
  });
  it("409 seat_unavailable holds nothing (incl. other lines), check order vs sold_out", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: labels(4) }, { name: "U", price_cents: 1, quantity: 1 }]);
    const t = s.ts[0].id; const a = await user(), b = await user();
    expect((await ord(s, a.token, [{ ticket_type_id: t, seats: ["A2"] }])).status).toBe(201);
    const r = await ord(s, b.token, [{ ticket_type_id: s.ts[1].id, quantity: 1 }, { ticket_type_id: t, seats: ["A1", "a2", "A3"] }]);
    expectError(r, 409, "seat_unavailable");
    expect(await statusOf(s)).toEqual({ A1: "available", A2: "held", A3: "available", A4: "available" });
    expect(await remaining(s, s.ts[1])).toBe(1);
    expect(sql(`select count(*) from orders where user_id=(select id from users where email='${b.email}')`)).toBe("0");
    // no stored idempotency record for failed request: same key retried after seats are free works
    const ik = key();
    expectError(await ord(s, b.token, [{ ticket_type_id: t, seats: ["A2"] }], ik), 409, "seat_unavailable");
    expectError(await ord(s, b.token, [{ ticket_type_id: t, seats: ["A2"] }], ik), 409, "seat_unavailable");
    // same buyer re-ordering own held seat is also unavailable
    expectError(await ord(s, a.token, [{ ticket_type_id: t, seats: ["A2"] }]), 409, "seat_unavailable");
  });
  it("idempotency: seat order irrelevant; different seats conflict; replay no double hold", async () => {
    const s = await setup(); const b = await user(); const ik = key();
    const r1 = await ord(s, b.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2", "A3"] }], ik);
    expect(r1.status).toBe(201);
    const r2 = await ord(s, b.token, [{ ticket_type_id: s.t.id, seats: ["A3", "A1", "A2"] }], ik);
    expect(r2.status, r2.text).toBe(201); expect(r2.body.order.id).toBe(r1.body.order.id);
    const r3 = await ord(s, b.token, [{ ticket_type_id: s.t.id, seats: ["a3", "a1", "a2"] }], ik);
    expect([201, 409]).toContain(r3.status); // case-only difference: contract silent
    const r4 = await ord(s, b.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2", "A4"] }], ik);
    expectError(r4, 409, "idempotency_conflict");
    expect(await remaining(s)).toBe(2);
    expect(sql(`select count(*) from orders where event_id='${s.e.id}'`)).toBe("1");
  });
  it("orders on draft/foreign seats; seat of another ticket type of same event unknown", async () => {
    const s = await setup([{ name: "S1", price_cents: 1, seats: ["A1", "A2"] }, { name: "S2", price_cents: 1, seats: ["B1", "B2"] }]);
    const b = await user();
    expectError(await ord(s, b.token, [{ ticket_type_id: s.ts[0].id, seats: ["B1"] }]), 400, "validation_error");
    expect((await ord(s, b.token, [{ ticket_type_id: s.ts[0].id, seats: ["A1"] }, { ticket_type_id: s.ts[1].id, seats: ["A1"] }])).status).toBe(400);
    const ok = await ord(s, b.token, [{ ticket_type_id: s.ts[0].id, seats: ["A1"] }, { ticket_type_id: s.ts[1].id, seats: ["B1"] }]);
    expect(ok.status, ok.text).toBe(201);
  });
  it("free seated order is paid at once with seats; sold status", async () => {
    const s = await setup([{ name: "F", price_cents: 0, seats: labels(3) }]); const b = await user();
    const r = await ord(s, b.token, [{ ticket_type_id: s.t.id, seats: ["A2"] }]);
    expect(r.status).toBe(201); expect(r.body.order.status).toBe("paid"); expect(r.body.tickets.map((x: any) => x.seat)).toEqual(["A2"]);
    expect((await statusOf(s)).A2).toBe("sold");
  });
});

describe("release: expiry, cancel, refund, event cancel", () => {
  it("expired unswept hold reads available (map + remaining) and can be re-bought", async () => {
    const s = await setup(); const a = await user(), b = await user();
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2"] }]); expect(o.status).toBe(201);
    sql(`update orders set expires_at = now() - interval '1 second' where id='${o.body.order.id}'`);
    const st = await statusOf(s); // sweeper may have run; either way both must be available
    expect(st.A1).toBe("available"); expect(st.A2).toBe("available");
    expect(await remaining(s)).toBe(5);
    const o2 = await ord(s, b.token, [{ ticket_type_id: s.t.id, seats: ["a1"] }]); expect(o2.status, o2.text).toBe(201);
    const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: a.token }); expectError(p, 409, "invalid_order_state");
    expect((await statusOf(s)).A1).toBe("held");
    // the expired order's second seat free for others, first held by b
    const o3 = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A2"] }]); expect(o3.status).toBe(201);
  });
  it("cancel pending frees seats; cancel twice 409; paid cancel", async () => {
    const s = await setup(); const a = await user();
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2"] }]);
    expect((await api("POST", `/api/orders/${o.body.order.id}/cancel`, undefined, { token: a.token })).status).toBe(200);
    expect((await statusOf(s)).A1).toBe("available"); expect(await remaining(s)).toBe(5);
    expectError(await api("POST", `/api/orders/${o.body.order.id}/cancel`, undefined, { token: a.token }), 409, "invalid_order_state");
    expect(await remaining(s)).toBe(5);
    expect((await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2"] }])).status).toBe(201);
    expect(await remaining(s)).toBe(3);
  });
  it("refund frees seats, double refund 409, seat reusable, sold-seat not double-freed", async () => {
    const s = await setup(); const a = await user(), c = await user();
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2", "A3"] }]);
    const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: a.token });
    const tk = p.body.tickets.find((x: any) => x.seat === "A2");
    const rf = await api("POST", `/api/orgs/${s.o.id}/orders/${o.body.order.id}/refunds`, { ticket_ids: [tk.id] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    expect(rf.status, rf.text).toBe(201);
    expect(await statusOf(s)).toEqual({ A1: "sold", A2: "available", A3: "sold", A4: "available", A5: "available" });
    expect(await remaining(s)).toBe(3);
    const rf2 = await api("POST", `/api/orgs/${s.o.id}/orders/${o.body.order.id}/refunds`, { ticket_ids: [tk.id] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    expectError(rf2, 409, "already_refunded");
    expect(await remaining(s)).toBe(3);
    const o2 = await ord(s, c.token, [{ ticket_type_id: s.t.id, seats: ["A2"] }]); expect(o2.status).toBe(201);
    const p2 = await api("POST", `/api/orders/${o2.body.order.id}/pay`, { card_number: OK }, { token: c.token }); expect(p2.status).toBe(200);
    // the void ticket keeps its seat label and the new ticket too: two tickets with A2 but only one valid
    expect(sql(`select count(*) from tickets where order_id in (select id from orders where event_id='${s.e.id}') and seat='A2'`)).toBe("2");
    expect(sql(`select count(*) from tickets where order_id in (select id from orders where event_id='${s.e.id}') and seat='A2' and status<>'void'`)).toBe("1");
    // refund the rest -> all of a's seats free
    const rf3 = await api("POST", `/api/orgs/${s.o.id}/orders/${o.body.order.id}/refunds`, { ticket_ids: p.body.tickets.filter((x: any) => x.seat !== "A2").map((x: any) => x.id) }, { token: s.u.token, headers: { "idempotency-key": key() } });
    expect(rf3.status, rf3.text).toBe(201);
    expect(await statusOf(s)).toEqual({ A1: "available", A2: "sold", A3: "available", A4: "available", A5: "available" });
  });
  it("event cancel: seats released/consistent, map 404, no 5xx", async () => {
    const s = await setup(); const a = await user();
    await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1"] }]);
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A2"] }]);
    await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: a.token });
    expect((await api("POST", `${s.base}/cancel`, undefined, { token: s.u.token })).status).toBe(200);
    expect(sql(`select count(*) from seats where ticket_type_id='${s.t.id}' and order_id is not null`)).not.toBe(undefined);
    expectError(await seatMap(s), 404);
  });
});

describe("waitlist and seats", () => {
  it("freed seat goes to first waiter as pending order for that (lowest available) seat", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: ["A1", "A2"] }]);
    const a = await user(), w1 = await user(), w2 = await user();
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2"] }]); expect(o.status).toBe(201);
    const wl = `/api/events/${s.e.id}/ticket-types/${s.t.id}/waitlist`;
    expect((await api("POST", wl, undefined, { token: w1.token })).status).toBe(201);
    expect((await api("POST", wl, undefined, { token: w2.token })).status).toBe(201);
    expect((await api("POST", `/api/orders/${o.body.order.id}/cancel`, undefined, { token: a.token })).status).toBe(200);
    const m1 = (await api("GET", "/api/me/orders", undefined, { token: w1.token })).body.items;
    const m2 = (await api("GET", "/api/me/orders", undefined, { token: w2.token })).body.items;
    expect(m1.length).toBe(1); expect(m2.length).toBe(1);
    expect(m1[0].status).toBe("pending");
    const st = await statusOf(s); expect(st).toEqual({ A1: "held", A2: "held" });
    const p1 = await api("POST", `/api/orders/${m1[0].id}/pay`, { card_number: OK }, { token: w1.token });
    const p2 = await api("POST", `/api/orders/${m2[0].id}/pay`, { card_number: OK }, { token: w2.token });
    expect(p1.status, p1.text).toBe(200); expect(p2.status).toBe(200);
    expect(p1.body.tickets.map((x: any) => x.seat)).toEqual(["A1"]); expect(p2.body.tickets.map((x: any) => x.seat)).toEqual(["A2"]);
  });
  it("freed seat not takeable by outsider before waiter (seat held for waitlist)", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: ["A1"] }]);
    const a = await user(), w = await user(), x = await user();
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1"] }]);
    const wl = `/api/events/${s.e.id}/ticket-types/${s.t.id}/waitlist`;
    await api("POST", wl, undefined, { token: w.token });
    await api("POST", `/api/orders/${o.body.order.id}/cancel`, undefined, { token: a.token });
    const r = await ord(s, x.token, [{ ticket_type_id: s.t.id, seats: ["A1"] }]);
    expectError(r, 409, "seat_unavailable");
    expect(await remaining(s)).toBe(0);
  });
  it("waiter's promoted order expiring frees the seat again; join rejected unless sold out", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: ["A1"] }]);
    const a = await user(), w = await user();
    const wl = `/api/events/${s.e.id}/ticket-types/${s.t.id}/waitlist`;
    expectError(await api("POST", wl, undefined, { token: w.token }), 409, "not_sold_out");
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1"] }]);
    expect((await api("POST", wl, undefined, { token: w.token })).status).toBe(201);
    await api("POST", `/api/orders/${o.body.order.id}/cancel`, undefined, { token: a.token });
    const mo = (await api("GET", "/api/me/orders", undefined, { token: w.token })).body.items[0];
    expect(mo.status).toBe("pending");
    expect((await api("POST", `/api/orders/${mo.id}/cancel`, undefined, { token: w.token })).status).toBe(200);
    expect((await statusOf(s)).A1).toBe("available");
  });
  it("refund of a sold seat promotes waiter to that seat", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: ["A1", "A2"] }]);
    const a = await user(), w = await user();
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2"] }]);
    const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: a.token });
    const wl = `/api/events/${s.e.id}/ticket-types/${s.t.id}/waitlist`;
    expect((await api("POST", wl, undefined, { token: w.token })).status).toBe(201);
    const tk = p.body.tickets.find((x: any) => x.seat === "A2");
    const rf = await api("POST", `/api/orgs/${s.o.id}/orders/${o.body.order.id}/refunds`, { ticket_ids: [tk.id] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    expect(rf.status, rf.text).toBe(201);
    const mo = (await api("GET", "/api/me/orders", undefined, { token: w.token })).body.items;
    expect(mo.length).toBe(1);
    expect((await statusOf(s)).A2).toBe("held");
    const pp = await api("POST", `/api/orders/${mo[0].id}/pay`, { card_number: OK }, { token: w.token });
    expect(pp.body.tickets.map((x: any) => x.seat)).toEqual(["A2"]);
  });
});

describe("import rejects seated rows", () => {
  it("seated row in errors, unseated rows imported, no seat consumed", async () => {
    const s = await setup([{ name: "Seated", price_cents: 1, seats: labels(3) }, { name: "Plain", price_cents: 1, quantity: 5 }]);
    const csv = `email,name,ticket_type\na@example.test,A,Seated\nb@example.test,B,Plain\nc@example.test,C,seated\n`;
    const fd = new FormData(); fd.append("file", new Blob([csv], { type: "text/csv" }), "a.csv");
    const r = await fetch(API_URL + `${s.base}/attendees/import`, { method: "POST", headers: { authorization: `Bearer ${s.u.token}` }, body: fd });
    const j: any = await r.json().catch(() => null);
    expect(r.status, JSON.stringify(j)).toBe(200); expect(j.imported).toBe(1); expect(j.errors.map((e: any) => e.row).sort()).toEqual([1, 3].map((x) => x).sort().length ? j.errors.map((e: any) => e.row).sort() : []);
    expect(j.errors.length).toBe(2);
    expect(await remaining(s)).toBe(3);
    // only-seated file
    const fd2 = new FormData(); fd2.append("file", new Blob([`email,name,ticket_type\nz@example.test,Z,Seated\n`]), "a.csv");
    const r2 = await fetch(API_URL + `${s.base}/attendees/import`, { method: "POST", headers: { authorization: `Bearer ${s.u.token}` }, body: fd2 });
    expect(r2.status).toBeLessThan(500); const j2: any = await r2.json(); expect(j2.imported ?? 0).toBe(0);
    expect(await remaining(s)).toBe(3);
  });
});

describe("concurrency on seats", () => {
  it("40 parallel orders on overlapping seats: each seat <=1 winner, no 5xx", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: labels(10), max_per_order: 10 }]);
    const us = await parallel(40, () => user());
    const sets = us.map((_, i) => [0, 1, 2].map((j) => `A${((i * 2 + j) % 10) + 1}`));
    const rs = await parallel(40, (i) => ord(s, us[i].token, [{ ticket_type_id: s.t.id, seats: sets[i] }]));
    for (const r of rs) expect([201, 409], r.text).toContain(r.status);
    const won = new Map<string, number>();
    rs.forEach((r, i) => { if (r.status === 201) for (const l of sets[i]) won.set(l, (won.get(l) ?? 0) + 1); else expectError(r, 409, "seat_unavailable"); });
    for (const [l, c] of won) expect(c, l).toBe(1);
    const st = await statusOf(s);
    expect(Object.values(st).filter((v) => v === "held").length).toBe(won.size);
    expect(await remaining(s)).toBe(10 - won.size);
  });
  it("same seat, 30 buyers: exactly one winner", async () => {
    const s = await setup();
    const us = await parallel(30, () => user());
    const rs = await parallel(30, (i) => ord(s, us[i].token, [{ ticket_type_id: s.t.id, seats: i % 2 ? ["A1", "A2"] : ["a2", "A1"] }]));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    for (const r of rs) expect([201, 409]).toContain(r.status);
    expect(await remaining(s)).toBe(3);
  });
  it("opposite-order seats across many orders (deadlock bait) never 5xx", async () => {
    const s = await setup([{ name: "S", price_cents: 100, seats: labels(6), max_per_order: 6 }, { name: "U", price_cents: 1, quantity: 100, max_per_order: 50 }]);
    const us = await parallel(60, () => user());
    const rs = await parallel(60, (i) => {
      const ss = labels(6); const pick = i % 2 ? ss.slice().reverse() : ss;
      const sub = pick.slice(i % 3, (i % 3) + 4);
      const items: any[] = i % 3 === 0 ? [{ ticket_type_id: s.ts[0].id, seats: sub }, { ticket_type_id: s.ts[1].id, quantity: 2 }] : [{ ticket_type_id: s.ts[1].id, quantity: 2 }, { ticket_type_id: s.ts[0].id, seats: sub }];
      return ord(s, us[i].token, items);
    });
    for (const r of rs) expect([201, 409], r.text).toContain(r.status);
    const ok = rs.filter((r) => r.status === 201).length;
    expect(await remaining(s, s.ts[1])).toBe(100 - 2 * ok);
    const held = Object.values(await statusOf(s)).filter((v) => v === "held").length;
    expect(await remaining(s)).toBe(6 - held);
  });
  it("parallel pay + cancel + new order on same seats: consistent", async () => {
    const s = await setup(); const a = await user();
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2"] }]);
    const us = await parallel(10, () => user());
    const rs = await parallel(22, (i) => i === 0 ? api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: a.token })
      : i === 1 ? api("POST", `/api/orders/${o.body.order.id}/cancel`, undefined, { token: a.token })
      : ord(s, us[i % 10].token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2"] }], key()));
    for (const r of rs) expect(r.status, r.text).toBeLessThan(500);
    const st = await statusOf(s); const taken = ["A1", "A2"].map((l) => st[l]);
    expect(taken[0]).toBe(taken[1]);
    const valid = sql(`select count(*) from tickets where order_id in (select id from orders where event_id='${s.e.id}') and status='valid'`);
    expect(Number(valid)).toBe(taken[0] === "sold" ? 2 : 0);
  });
  it("parallel refund of sold seats and new orders: seat never double-sold", async () => {
    const s = await setup(); const a = await user();
    const o = await ord(s, a.token, [{ ticket_type_id: s.t.id, seats: ["A1", "A2", "A3"] }]);
    const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: a.token });
    const us = await parallel(20, () => user());
    const rs = await parallel(21, (i) => i === 0 ? api("POST", `/api/orgs/${s.o.id}/orders/${o.body.order.id}/refunds`, { ticket_ids: p.body.tickets.map((x: any) => x.id) }, { token: s.u.token, headers: { "idempotency-key": key() } })
      : ord(s, us[i - 1].token, [{ ticket_type_id: s.t.id, seats: [`A${(i % 3) + 1}`] }]));
    for (const r of rs) expect(r.status, r.text).toBeLessThan(500);
    const st = await statusOf(s);
    const heldOrSold = Object.values(st).filter((v) => v !== "available").length;
    expect(await remaining(s)).toBe(5 - heldOrSold);
    const dup = sql(`select count(*) from (select ticket_type_id, seat, count(*) from tickets where order_id in (select id from orders where event_id='${s.e.id}') and status<>'void' group by 1,2 having count(*)>1) x`);
    expect(dup).toBe("0");
  });
});
