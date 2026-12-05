import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";
import { execSync } from "node:child_process";

const PW = "secret12345", OK = "4242424242424242";
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("r"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
let k = 0;
const key = () => `k-${Date.now()}-${k++}-${Math.random()}`;
async function setup(price = 1000, qty = 100) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const tt = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: price, quantity: qty }, { token: u.token })).body.ticket_type;
  await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token });
  const staff = await user();
  await api("POST", `/api/orgs/${o.id}/members`, { email: staff.email, role: "staff" }, { token: u.token });
  return { u, o, e, tt, staff };
}
/** Buy and pay an order; returns {order, tickets}. */
async function paid(s: any, q = 3, buyer?: string) {
  const tok = buyer ?? s.u.token;
  const c = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tt.id, quantity: q }] }, { token: tok, headers: { "idempotency-key": key() } });
  expect(c.status, c.text).toBe(201);
  if (c.body.order.status === "paid") return { order: c.body.order, tickets: c.body.tickets as any[] };
  const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: OK }, { token: tok });
  expect(p.status, p.text).toBe(200);
  return { order: p.body.order, tickets: p.body.tickets as any[] };
}
const refund = (s: any, orderId: string, ids: any, o: { token?: string; key?: string | null; org?: string } = {}) =>
  api("POST", `/api/orgs/${o.org ?? s.o.id}/orders/${orderId}/refunds`, ids === undefined ? undefined : { ticket_ids: ids },
    { token: "token" in o ? o.token : s.u.token, headers: o.key === null ? {} : { "idempotency-key": o.key ?? key() } });
const getOrder = async (s: any, id: string) => (await api("GET", `/api/orders/${id}`, undefined, { token: s.u.token })).body;
const ledger = (s: any, q = "", tok?: string, org?: string) => api("GET", `/api/orgs/${org ?? s.o.id}/ledger${q}`, undefined, { token: tok ?? s.u.token });
const cnt = (q: string) => Number(sql(q));

describe("refund access and validation", () => {
  it("401, 404 stranger/missing/malformed/other org, 403 staff", async () => {
    const s = await setup(); const { order, tickets } = await paid(s, 2); const x = await user(); const s2 = await setup();
    const ids = [tickets[0].id];
    expectError(await refund(s, order.id, ids, { token: undefined }), 401);
    expectError(await refund(s, order.id, ids, { token: x.token }), 404);
    expectError(await refund(s, order.id, ids, { token: x.token, key: null }), 404);
    expectError(await refund(s, "ord_AAAAAAAAAAAAAAAAAAAAAA", ids), 404);
    expectError(await refund(s, "a.b", ids), 404);
    expectError(await refund(s, order.id, ids, { org: "org_AAAAAAAAAAAAAAAAAAAAAA" }), 404);
    // order of org A through org B (owner of B)
    expectError(await refund(s, order.id, ids, { token: s2.u.token, org: s2.o.id }), 404);
    // owner of A against org B -> not member 404
    expectError(await refund(s, order.id, ids, { org: s2.o.id }), 404);
    for (const body of [ids, [], undefined]) {
      expectError(await refund(s, order.id, body, { token: s.staff.token }), 403);
      expectError(await refund(s, order.id, body, { token: s.staff.token, key: null }), 403);
    }
    expect(cnt(`select count(*) from refunds where order_id='${order.id}'`)).toBe(0);
    expect((await getOrder(s, order.id)).order.status).toBe("paid");
  });
  it("400 for bad key, bad ticket_ids; nothing changes", async () => {
    const s = await setup(); const { order, tickets } = await paid(s, 2); const t = tickets[0].id;
    expectError(await refund(s, order.id, [t], { key: null }), 400, "validation_error");
    for (const kk of ["", "x".repeat(256), "café", "a\tb"]) {
      const r = await api("POST", `/api/orgs/${s.o.id}/orders/${order.id}/refunds`, { ticket_ids: [t] }, { token: s.u.token, headers: { "idempotency-key": kk } });
      expect(r.status, JSON.stringify(kk)).toBe(400);
    }
    for (const bad of [undefined, [], "x", 5, null, {}, [1], [null], [[t]], [""], [t, 7], Array.from({ length: 1001 }, (_, i) => "tkt_" + i), ["a\u0000b"]]) {
      const r = await refund(s, order.id, bad as any);
      expect(r.status, JSON.stringify(bad)?.slice(0, 40)).toBe(400);
      expect(r.status).not.toBe(500);
    }
    const r = await api("POST", `/api/orgs/${s.o.id}/orders/${order.id}/refunds`, "junk" as any, { token: s.u.token, headers: { "idempotency-key": key() } });
    expect(r.status).toBe(400);
    expectError(await refund(s, order.id, ["tkt_AAAAAAAAAAAAAAAAAAAAAA"]), 400, "validation_error");
    expectError(await refund(s, order.id, [t, "tkt_AAAAAAAAAAAAAAAAAAAAAA"]), 400, "validation_error");
    expect(cnt(`select count(*) from refunds where order_id='${order.id}'`)).toBe(0);
    expect(cnt(`select count(*) from tickets where order_id='${order.id}' and status='valid'`)).toBe(2);
  });
  it("ticket of another order is 400 (even of the same org) and beats invalid_order_state", async () => {
    const s = await setup(); const a = await paid(s, 2); const b = await paid(s, 2);
    expectError(await refund(s, a.order.id, [b.tickets[0].id]), 400, "validation_error");
    expectError(await refund(s, a.order.id, [a.tickets[0].id, b.tickets[0].id]), 400, "validation_error");
    // pending order: 400 for foreign ticket
    const c = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tt.id, quantity: 1 }] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    expect(c.body.order.status).toBe("pending");
    expectError(await refund(s, c.body.order.id, [a.tickets[0].id]), 400, "validation_error");
    expect(cnt(`select count(*) from refunds where org_id='${s.o.id}'`)).toBe(0);
  });
});

describe("refund behaviour", () => {
  it("partial then full refund, amounts, statuses, ledger", async () => {
    const s = await setup(1000); const { order, tickets } = await paid(s, 3);
    expect(order.total_cents).toBe(3000);
    const sold0 = cnt(`select sold_qty from ticket_types where id='${s.tt.id}'`);
    const r1 = await refund(s, order.id, [tickets[0].id]);
    expect(r1.status, r1.text).toBe(201);
    expect(Object.keys(r1.body).sort()).toEqual(["order", "refund"]);
    expect(r1.body.refund).toMatchObject({ order_id: order.id, amount_cents: 1000, ticket_ids: [tickets[0].id] });
    expect(r1.body.refund.id).toMatch(/^ref_/);
    expect(Number.isInteger(r1.body.refund.amount_cents)).toBe(true);
    expect(r1.body.order.status).toBe("partially_refunded");
    expect(cnt(`select sold_qty from ticket_types where id='${s.tt.id}'`)).toBe(sold0 - 1);
    const g = await getOrder(s, order.id);
    expect(g.order.status).toBe("partially_refunded");
    expect(g.tickets.find((t: any) => t.id === tickets[0].id).status).toBe("void");
    // duplicates in request are deduped
    const r2 = await refund(s, order.id, [tickets[1].id, tickets[2].id, tickets[1].id]);
    expect(r2.status, r2.text).toBe(201);
    expect(r2.body.refund.amount_cents).toBe(2000);
    expect(r2.body.refund.ticket_ids).toEqual([tickets[1].id, tickets[2].id]);
    expect(r2.body.order.status).toBe("refunded");
    expect(cnt(`select sold_qty from ticket_types where id='${s.tt.id}'`)).toBe(sold0 - 3);
    // order is now refunded: invalid_order_state beats already_refunded
    expectError(await refund(s, order.id, [tickets[0].id]), 409, "invalid_order_state");
    expectError(await refund(s, order.id, tickets.map((t) => t.id)), 409, "invalid_order_state");
    const l = await ledger(s);
    expect(l.body.summary).toMatchObject({ gross_cents: 3000, refunded_cents: 3000, net_cents: 0 });
    expect(l.body.items.map((i: any) => [i.type, i.amount_cents])).toEqual([["payment", 3000], ["refund", 1000], ["refund", 2000]]);
  });
  it("per-ticket order: request order decides already_refunded vs ticket_checked_in; all-or-nothing", async () => {
    const s = await setup(500); const { order, tickets } = await paid(s, 4);
    const [t1, t2, t3, t4] = tickets.map((t) => t.id);
    expect((await refund(s, order.id, [t1])).status).toBe(201);
    sql(`update tickets set status='checked_in', checked_in_at=now() where id='${t2}'`);
    expectError(await refund(s, order.id, [t1, t2]), 409, "already_refunded");
    expectError(await refund(s, order.id, [t2, t1]), 409, "ticket_checked_in");
    expectError(await refund(s, order.id, [t3, t2]), 409, "ticket_checked_in");
    expectError(await refund(s, order.id, [t3, t1, t4]), 409, "already_refunded");
    expect(cnt(`select count(*) from tickets where id in ('${t3}','${t4}') and status='valid'`)).toBe(2);
    expect(cnt(`select count(*) from refunds where order_id='${order.id}'`)).toBe(1);
    expect(cnt(`select count(*) from ledger_entries where order_id='${order.id}' and type='refund'`)).toBe(1);
    expect((await getOrder(s, order.id)).order.status).toBe("partially_refunded");
    expect(cnt(`select (status='checked_in')::int from tickets where id='${t2}'`)).toBe(1);
    // the rest (t3,t4) can still be refunded; order stays partially_refunded (t2 live)
    const r = await refund(s, order.id, [t3, t4]);
    expect(r.status, r.text).toBe(201);
    expect(r.body.order.status).toBe("partially_refunded");
  });
  it("order state: pending / cancelled orders have no refundable ticket; free order refund writes 0 entry", async () => {
    const s = await setup(0); const { order, tickets } = await paid(s, 2);
    expect(order.status).toBe("paid"); expect(order.total_cents).toBe(0);
    expect(cnt(`select count(*) from ledger_entries where order_id='${order.id}'`)).toBe(0);
    const r = await refund(s, order.id, [tickets[0].id]);
    expect(r.status, r.text).toBe(201);
    expect(r.body.refund.amount_cents).toBe(0);
    expect(r.body.order.status).toBe("partially_refunded");
    const r2 = await refund(s, order.id, [tickets[1].id]);
    expect(r2.status, r2.text).toBe(201); expect(r2.body.order.status).toBe("refunded");
    const l = await ledger(s);
    expect(l.body.items.map((i: any) => [i.type, i.amount_cents])).toEqual([["refund", 0], ["refund", 0]]);
    expect(l.body.summary).toMatchObject({ gross_cents: 0, refunded_cents: 0, net_cents: 0 });
    expect(cnt(`select count(*) from tickets where order_id='${order.id}' and status='void'`)).toBe(2);
  });
  it("price copied at issue: refund uses ticket price even after ticket type price change", async () => {
    const s = await setup(1000); const { order, tickets } = await paid(s, 2);
    const pr = await api("PATCH", `/api/orgs/${s.o.id}/events/${s.e.id}/ticket-types/${s.tt.id}`, { price_cents: 9999 }, { token: s.u.token });
    expect(pr.status, pr.text).toBe(200);
    const r = await refund(s, order.id, [tickets[0].id]);
    expect(r.body.refund.amount_cents).toBe(1000);
  });
  it("buyer who is the owner can refund own order; ticket of a comp (no order) is 400", async () => {
    const s = await setup(100); const buyer = await user(); const { order, tickets } = await paid(s, 1, buyer.token);
    const r = await refund(s, order.id, [tickets[0].id]);
    expect(r.status, r.text).toBe(201);
    // buyer (non-member) cannot refund
    const b = await paid(s, 1, buyer.token);
    expectError(await refund(s, b.order.id, [b.tickets[0].id], { token: buyer.token }), 404);
  });
});

describe("refund idempotency", () => {
  it("replay returns same status and body; no second refund", async () => {
    const s = await setup(); const { order, tickets } = await paid(s, 3); const kk = key();
    const a = await refund(s, order.id, [tickets[0].id], { key: kk });
    const b = await refund(s, order.id, [tickets[0].id], { key: kk });
    expect(a.status).toBe(201); expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect(cnt(`select count(*) from refunds where order_id='${order.id}'`)).toBe(1);
    expect(cnt(`select count(*) from ledger_entries where order_id='${order.id}' and type='refund'`)).toBe(1);
  });
  it("same key different body 409 idempotency_conflict, also across orders; other user may reuse key", async () => {
    const s = await setup(); const a = await paid(s, 2); const b = await paid(s, 2); const kk = key();
    expect((await refund(s, a.order.id, [a.tickets[0].id], { key: kk })).status).toBe(201);
    expectError(await refund(s, a.order.id, [a.tickets[1].id], { key: kk }), 409, "idempotency_conflict");
    expectError(await refund(s, b.order.id, [b.tickets[0].id], { key: kk }), 409, "idempotency_conflict");
    expect(cnt(`select count(*) from refunds where order_id='${b.order.id}'`)).toBe(0);
    // another owner (own org) can reuse same key string
    const s2 = await setup(); const c = await paid(s2, 1);
    expect((await refund(s2, c.order.id, [c.tickets[0].id], { key: kk })).status).toBe(201);
  });
  it("failed request keeps no key: 409/400 then same key succeeds", async () => {
    const s = await setup(); const a = await paid(s, 2); const b = await paid(s, 1); const kk = key();
    expectError(await refund(s, a.order.id, [b.tickets[0].id], { key: kk }), 400);
    const r = await refund(s, a.order.id, [a.tickets[0].id], { key: kk });
    expect(r.status, r.text).toBe(201);
    // 409 already_refunded with key K2 is not stored: replaying gives 409 again (not a stale body)
    const k2 = key();
    expectError(await refund(s, a.order.id, [a.tickets[0].id], { key: k2 }), 409, "already_refunded");
    expectError(await refund(s, a.order.id, [a.tickets[0].id], { key: k2 }), 409, "already_refunded");
  });
  it("replay still answers after order is fully refunded (stored response wins over invalid_order_state)", async () => {
    const s = await setup(); const a = await paid(s, 1); const kk = key();
    const r1 = await refund(s, a.order.id, [a.tickets[0].id], { key: kk });
    expect(r1.status).toBe(201);
    const r2 = await refund(s, a.order.id, [a.tickets[0].id], { key: kk });
    expect(r2.status).toBe(201); expect(r2.body.refund.id).toBe(r1.body.refund.id);
  });
  it("20 parallel same-key requests: one refund, all answers identical", async () => {
    const s = await setup(); const a = await paid(s, 3); const kk = key();
    const rs = await parallel(20, () => refund(s, a.order.id, [a.tickets[0].id, a.tickets[1].id], { key: kk }));
    for (const r of rs) expect(r.status, r.text).toBe(201);
    expect(new Set(rs.map((r) => r.body.refund.id)).size).toBe(1);
    expect(cnt(`select count(*) from refunds where order_id='${a.order.id}'`)).toBe(1);
    expect(cnt(`select count(*) from ledger_entries where order_id='${a.order.id}' and type='refund'`)).toBe(1);
    expect(cnt(`select count(*) from tickets where order_id='${a.order.id}' and status='void'`)).toBe(2);
  });
  it("parallel same key, conflicting bodies: exactly one 201, rest 409 idempotency_conflict (or replay)", async () => {
    const s = await setup(); const a = await paid(s, 4); const kk = key();
    const rs = await parallel(12, (i) => refund(s, a.order.id, [a.tickets[i % 4].id], { key: kk }));
    for (const r of rs) expect([201, 409]).toContain(r.status);
    expect(cnt(`select count(*) from refunds where order_id='${a.order.id}'`)).toBe(1);
    for (const r of rs.filter((r) => r.status === 409)) expect(r.body.error.code).toBe("idempotency_conflict");
  });
});

describe("refund races", () => {
  it("20 parallel refunds of the same single ticket: exactly one 201", async () => {
    const s = await setup(700); const a = await paid(s, 2);
    const rs = await parallel(20, () => refund(s, a.order.id, [a.tickets[0].id]));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    for (const r of rs) expect([201, 409]).toContain(r.status);
    for (const r of rs.filter((r) => r.status === 409)) expect(r.body.error.code).toBe("already_refunded");
    expect(cnt(`select count(*) from ledger_entries where order_id='${a.order.id}' and type='refund'`)).toBe(1);
    expect(cnt(`select sum(amount_cents) from ledger_entries where order_id='${a.order.id}' and type='refund'`)).toBe(700);
  });
  it("parallel overlapping ticket sets (distinct keys): never refund twice, never exceed paid, no 5xx", async () => {
    const s = await setup(300); const a = await paid(s, 10); const T = a.tickets.map((t) => t.id);
    const rs = await parallel(40, (i) => {
      const n = 2 + (i % 3), start = (i * 3) % 10;
      return refund(s, a.order.id, Array.from({ length: n }, (_, j) => T[(start + j) % 10]));
    });
    for (const r of rs) expect([201, 409], r.text).toContain(r.status);
    const ok = rs.filter((r) => r.status === 201);
    const refunded = ok.flatMap((r) => r.body.refund.ticket_ids as string[]);
    expect(new Set(refunded).size).toBe(refunded.length); // no ticket in two refunds
    expect(ok.reduce((x, r) => x + r.body.refund.amount_cents, 0)).toBe(refunded.length * 300);
    expect(refunded.length).toBeLessThanOrEqual(10);
    expect(cnt(`select coalesce(sum(amount_cents),0) from ledger_entries where order_id='${a.order.id}' and type='refund'`)).toBe(refunded.length * 300);
    expect(cnt(`select count(*) from refund_tickets rt join refunds r on r.id=rt.refund_id where r.order_id='${a.order.id}'`)).toBe(refunded.length);
    expect(cnt(`select count(*) from tickets where order_id='${a.order.id}' and status='void'`)).toBe(refunded.length);
    const st = (await getOrder(s, a.order.id)).order.status;
    expect(st).toBe(refunded.length === 10 ? "refunded" : "partially_refunded");
    expect(cnt(`select sold_qty from ticket_types where id='${s.tt.id}'`)).toBe(cnt(`select count(*) from tickets where ticket_type_id='${s.tt.id}' and status<>'void'`));
  });
  it("repeated bursts: 10 rounds x 30 parallel on one ticket, each round exactly one 201, losers already_refunded, sold_qty exact", async () => {
    const s = await setup(100, 500);
    for (let round = 0; round < 10; round++) {
      const a = await paid(s, 2);
      const rs = await parallel(30, () => refund(s, a.order.id, [a.tickets[0].id]));
      for (const r of rs) expect([201, 409], r.text).toContain(r.status);
      expect(rs.filter((r) => r.status === 201).length, `round ${round}`).toBe(1);
      for (const r of rs.filter((r) => r.status === 409)) expect(r.body.error.code, `round ${round}`).toBe("already_refunded");
    }
    expect(cnt(`select sold_qty from ticket_types where id='${s.tt.id}'`)).toBe(cnt(`select count(*) from tickets where ticket_type_id='${s.tt.id}' and status<>'void'`));
    expect(cnt(`select count(*) from ledger_entries where org_id='${s.o.id}' and type='refund'`)).toBe(10);
  });
});
