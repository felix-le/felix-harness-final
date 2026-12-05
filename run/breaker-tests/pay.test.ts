import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";
import { execSync } from "node:child_process";

const PW = "secret12345";
const OK = "4242424242424242", DECL = "4000000000000002";
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("p"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const TTS: string[] = [];
async function setup(price = 1000, qty = 50) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const tt = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: price, quantity: qty }, { token: u.token })).body.ticket_type;
  await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token });
  TTS.push(tt.id);
  return { u, o, e, tt };
}
let k = 0;
const mk = async (s: any, tok: string, q = 1) => {
  const r = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tt.id, quantity: q }] }, { token: tok, headers: { "idempotency-key": `k-${Date.now()}-${k++}-${Math.random()}` } });
  if (r.status !== 201) throw new Error("order " + r.text);
  return r.body.order as any;
};
const pay = (id: string, tok?: string, card: any = OK) => api("POST", `/api/orders/${id}/pay`, { card_number: card }, { token: tok });
const cancel = (id: string, tok?: string) => api("POST", `/api/orders/${id}/cancel`, undefined, { token: tok });
const MISSING = "ord_AAAAAAAAAAAAAAAAAAAAAA";

describe("pay check order", () => {
  it("401, 404 missing/malformed, 404 before 400", async () => {
    const s = await setup(); const o = await mk(s, s.u.token);
    expectError(await pay(o.id, undefined), 401);
    expectError(await cancel(o.id, undefined), 401);
    expectError(await pay(MISSING, s.u.token, "junk"), 404);
    expectError(await pay("a.b", s.u.token), 404);
    expectError(await cancel(MISSING, s.u.token), 404);
  });
  it("cross-tenant stranger 404 on pay/cancel/get", async () => {
    const s = await setup(); const o = await mk(s, s.u.token); const x = await user();
    expectError(await pay(o.id, x.token), 404);
    expectError(await pay(o.id, x.token, "junk"), 404);
    expectError(await cancel(o.id, x.token), 404);
    expectError(await api("GET", `/api/orders/${o.id}`, undefined, { token: x.token }), 404);
    expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: s.u.token })).status).toBe(200);
  });
  it("non-buyer owner/staff 403 (before 400 and 409), orders untouched", async () => {
    const s = await setup(); const buyer = await user(); const staff = await user();
    expect((await api("POST", `/api/orgs/${s.o.id}/members`, { email: staff.email, role: "staff" }, { token: s.u.token })).status).toBe(201);
    const o = await mk(s, buyer.token);
    for (const t of [s.u.token, staff.token]) {
      expectError(await pay(o.id, t), 403);
      expectError(await pay(o.id, t, "junk"), 403);
      expectError(await cancel(o.id, t), 403);
      expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: t })).status).toBe(200);
    }
    expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: buyer.token })).body.order.status).toBe("pending");
    expect(Number(sql(`select count(*) from ledger_entries where order_id='${o.id}'`))).toBe(0);
  });
  it("400 invalid_card for bad cards, order stays pending, no ledger", async () => {
    const s = await setup(); const o = await mk(s, s.u.token);
    for (const c of ["", "123", "4242424242424243", " 4242424242424242", 4242424242424242, null, undefined, {}, [OK], "4242-4242-4242-4242", "\u0000"]) {
      const r = await api("POST", `/api/orders/${o.id}/pay`, c === undefined ? {} : { card_number: c }, { token: s.u.token });
      expect(r.status, JSON.stringify(c)).toBe(400);
    }
    expectError(await pay(o.id, s.u.token, "9999"), 400, "invalid_card");
    for (const body of [undefined, "junk"]) {
      const r = await api("POST", `/api/orders/${o.id}/pay`, body as any, { token: s.u.token }); expect(r.status).toBe(400);
    }
    expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: s.u.token })).body.order.status).toBe("pending");
    expect(Number(sql(`select count(*) from ledger_entries where order_id='${o.id}'`))).toBe(0);
  });
  it("400 beats 409: bad card on a cancelled order is 400; good card on cancelled is 409; declined on cancelled is 409 not 402", async () => {
    const s = await setup(); const o = await mk(s, s.u.token);
    expect((await cancel(o.id, s.u.token)).status).toBe(200);
    expectError(await pay(o.id, s.u.token, "junk"), 400, "invalid_card");
    expectError(await pay(o.id, s.u.token, OK), 409, "invalid_order_state");
    expectError(await pay(o.id, s.u.token, DECL), 409, "invalid_order_state");
  });
  it("402 declined: stays pending, no tickets, no ledger, retry with good card works", async () => {
    const s = await setup(); const o = await mk(s, s.u.token, 2);
    expectError(await pay(o.id, s.u.token, DECL), 402, "payment_declined");
    expectError(await pay(o.id, s.u.token, DECL), 402, "payment_declined");
    const g = (await api("GET", `/api/orders/${o.id}`, undefined, { token: s.u.token })).body;
    expect(g.order.status).toBe("pending"); expect(g.tickets).toEqual([]); expect(g.order.card_last4).toBeNull();
    expect(Number(sql(`select count(*) from ledger_entries where order_id='${o.id}'`))).toBe(0);
    const r = await pay(o.id, s.u.token);
    expect(r.status).toBe(200);
  });
});

describe("pay success", () => {
  it("200 shape, tickets, ledger, card not stored", async () => {
    const s = await setup(1234); const o = await mk(s, s.u.token, 3);
    const r = await pay(o.id, s.u.token);
    expect(r.status).toBe(200);
    expect(r.body.order.status).toBe("paid"); expect(r.body.order.card_last4).toBe("4242"); expect(r.body.order.paid_at).not.toBeNull();
    expect(r.body.order.total_cents).toBe(3702);
    expect(r.body.tickets.length).toBe(3);
    const codes = new Set(r.body.tickets.map((t: any) => t.code)); expect(codes.size).toBe(3);
    for (const t of r.body.tickets) { expect(t.holder_email).toBe(s.u.email); expect(t.price_cents).toBe(1234); expect(t.status).toBe("valid"); expect(t.order_id).toBe(o.id); expect(t.ticket_type_id).toBe(s.tt.id); }
    expect(sql(`select type||':'||amount_cents from ledger_entries where order_id='${o.id}'`)).toBe("payment:3702");
    expect(r.text).not.toContain(OK);
    expect(Number(sql(`select count(*) from orders where id='${o.id}' and row_to_json(orders)::text like '%${OK}%'`))).toBe(0);
    expectError(await pay(o.id, s.u.token), 409, "invalid_order_state");
    expectError(await cancel(o.id, s.u.token), 409, "invalid_order_state");
    expect(Number(sql(`select sold_qty from ticket_types where id='${s.tt.id}'`))).toBe(3);
    const rem = (await api("GET", `/api/events/${s.e.id}/ticket-types`)).body;
    const t0 = (rem.items ?? rem.ticket_types ?? rem).find?.((t: any) => t.id === s.tt.id); if (t0) expect(t0.remaining).toBe(47);
  });
  it("parallel double-pay: exactly one 200, one ledger row, tickets once", async () => {
    for (let round = 0; round < 5; round++) {
      const s = await setup(500); const o = await mk(s, s.u.token, 2);
      const rs = await parallel(12, () => pay(o.id, s.u.token));
      expect(rs.filter((r) => r.status === 200).length).toBe(1);
      expect(rs.filter((r) => r.status !== 200).every((r) => r.status === 409)).toBe(true);
      expect(Number(sql(`select count(*) from ledger_entries where order_id='${o.id}' and type='payment'`))).toBe(1);
      expect(Number(sql(`select count(*) from tickets where order_id='${o.id}'`))).toBe(2);
      expect(Number(sql(`select sold_qty from ticket_types where id='${s.tt.id}'`))).toBe(2);
    }
  });
  it("pay vs cancel race: consistent end state", async () => {
    for (let round = 0; round < 8; round++) {
      const s = await setup(500); const o = await mk(s, s.u.token, 2);
      const rs = await parallel(6, (i) => (i % 2 ? cancel(o.id, s.u.token) : pay(o.id, s.u.token)));
      expect(rs.every((r) => [200, 409].includes(r.status))).toBe(true);
      const payOk = rs.filter((r, i) => i % 2 === 0 && r.status === 200).length, canOk = rs.filter((r, i) => i % 2 === 1 && r.status === 200).length;
      expect(payOk + canOk).toBe(1);
      const st = (await api("GET", `/api/orders/${o.id}`, undefined, { token: s.u.token })).body;
      const led = Number(sql(`select count(*) from ledger_entries where order_id='${o.id}'`));
      const sold = Number(sql(`select sold_qty from ticket_types where id='${s.tt.id}'`));
      if (payOk) { expect(st.order.status).toBe("paid"); expect(led).toBe(1); expect(st.tickets.length).toBe(2); expect(sold).toBe(2); }
      else { expect(st.order.status).toBe("cancelled"); expect(led).toBe(0); expect(st.tickets.length).toBe(0); expect(sold).toBe(0); }
    }
  });
  it("many orders on a scarce type paid in parallel never oversell", async () => {
    const s = await setup(100, 5);
    const os: any[] = []; for (let i = 0; i < 5; i++) os.push(await mk(s, s.u.token, 1));
    const rs = await parallel(20, (i) => pay(os[i % 5].id, s.u.token));
    expect(rs.filter((r) => r.status === 200).length).toBe(5);
    expect(Number(sql(`select sold_qty from ticket_types where id='${s.tt.id}'`))).toBe(5);
    expect(Number(sql(`select count(*) from ledger_entries where org_id='${s.o.id}' and type='payment'`))).toBe(5);
  });
});

describe("cancel", () => {
  it("cancel pending: 200, releases inventory immediately, then 409 twice", async () => {
    const s = await setup(100, 2); const o = await mk(s, s.u.token, 2);
    const x = await user();
    expectError(await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tt.id, quantity: 1 }] }, { token: x.token, headers: { "idempotency-key": "z1" + Math.random() } }), 409, "sold_out");
    const r = await cancel(o.id, s.u.token);
    expect(r.status).toBe(200); expect(r.body.order.status).toBe("cancelled"); expect(Object.keys(r.body)).toEqual(["order"]);
    expectError(await cancel(o.id, s.u.token), 409, "invalid_order_state");
    expectError(await pay(o.id, s.u.token), 409, "invalid_order_state");
    const r2 = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tt.id, quantity: 2 }] }, { token: x.token, headers: { "idempotency-key": "z2" + Math.random() } });
    expect(r2.status).toBe(201);
  });
  it("parallel double cancel: one 200, rest 409", async () => {
    const s = await setup(); const o = await mk(s, s.u.token);
    const rs = await parallel(8, () => cancel(o.id, s.u.token));
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
    expect(rs.filter((r) => r.status !== 200).every((r) => r.status === 409)).toBe(true);
  });
});

describe("order reads", () => {
  it("GET order shape; /me/orders scoped, paginated, oldest first; bad limit/cursor 400", async () => {
    const s = await setup(); const other = await user();
    const mine: string[] = [];
    for (let i = 0; i < 5; i++) mine.push((await mk(s, s.u.token)).id);
    await mk(s, other.token);
    const seen: string[] = []; let cur: string | null = null;
    for (let p = 0; p < 10; p++) {
      const r: any = await api("GET", `/api/me/orders?limit=2${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`, undefined, { token: s.u.token });
      expect(r.status).toBe(200); expect(r.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...r.body.items.map((o: any) => o.id)); cur = r.body.next_cursor; if (!cur) break;
    }
    expect(seen.filter((x) => mine.includes(x))).toEqual(mine); expect(seen.length).toBe(5);
    for (const q of ["limit=0", "limit=-1", "limit=abc", "limit=", "limit=1&limit=2", "cursor=garbage", "limit=1.5"])
      expectError(await api("GET", `/api/me/orders?${q}`, undefined, { token: s.u.token }), 400, "validation_error");
    expect((await api("GET", `/api/me/orders?limit=1000`, undefined, { token: s.u.token })).status).toBe(200);
    expectError(await api("GET", `/api/me/orders`), 401);
    // cursor from another list is rejected
    const c2 = (await api("GET", `/api/me/orders?limit=1`, undefined, { token: s.u.token })).body.next_cursor;
    expectError(await api("GET", `/api/me/tickets?cursor=${encodeURIComponent(c2)}`, undefined, { token: s.u.token }), 400, "validation_error");
    expectError(await api("GET", `/api/orgs/${s.o.id}/orders?cursor=${encodeURIComponent(c2)}`, undefined, { token: s.u.token }), 400, "validation_error");
  });
  it("effective status in lists matches get", async () => {
    const s = await setup(); const o = await mk(s, s.u.token); await cancel(o.id, s.u.token);
    const l = (await api("GET", `/api/me/orders`, undefined, { token: s.u.token })).body.items.find((x: any) => x.id === o.id);
    expect(l.status).toBe("cancelled");
    expect(Object.keys(l).sort()).toEqual(["card_last4","created_at","discount_cents","event_id","expires_at","fees_cents","id","items","paid_at","status","subtotal_cents","tax_cents","total_cents","user_id"]);
  });
  it("/me/tickets: by holder email, case-insensitive, scoped; paid only", async () => {
    const s = await setup(); const o = await mk(s, s.u.token, 2); const other = await user();
    expect((await api("GET", `/api/me/tickets`, undefined, { token: s.u.token })).body.items.length).toBe(0);
    await pay(o.id, s.u.token);
    const r = await api("GET", `/api/me/tickets?limit=1`, undefined, { token: s.u.token });
    expect(r.status).toBe(200); expect(r.body.items.length).toBe(1); expect(r.body.next_cursor).toBeTruthy();
    const r2 = await api("GET", `/api/me/tickets?limit=5&cursor=${encodeURIComponent(r.body.next_cursor)}`, undefined, { token: s.u.token });
    expect(r2.body.items.length).toBe(1); expect(r2.body.items[0].id).not.toBe(r.body.items[0].id);
    expect((await api("GET", `/api/me/tickets`, undefined, { token: other.token })).body.items.length).toBe(0);
  });
  it("org orders: staff/owner see, buyer non-member 404, scoped to org", async () => {
    const s = await setup(); const s2 = await setup(); const buyer = await user(); const staff = await user();
    await api("POST", `/api/orgs/${s.o.id}/members`, { email: staff.email, role: "staff" }, { token: s.u.token });
    const a = await mk(s, buyer.token); const b = await mk(s2, buyer.token);
    for (const t of [s.u.token, staff.token]) {
      const r = await api("GET", `/api/orgs/${s.o.id}/orders`, undefined, { token: t });
      expect(r.status).toBe(200); const ids = r.body.items.map((x: any) => x.id);
      expect(ids).toContain(a.id); expect(ids).not.toContain(b.id);
    }
    expectError(await api("GET", `/api/orgs/${s.o.id}/orders`, undefined, { token: buyer.token }), 404);
    expectError(await api("GET", `/api/orgs/${s.o.id}/orders`, undefined, { token: s2.u.token }), 404);
    expectError(await api("GET", `/api/orgs/${s.o.id}/orders`), 401);
    expectError(await api("GET", `/api/orgs/${s.o.id}/orders?limit=0`, undefined, { token: s.u.token }), 400);
    // staff of org A cannot read org B order
    expectError(await api("GET", `/api/orders/${b.id}`, undefined, { token: staff.token }), 404);
  });
});

describe("invariants (SQL)", () => {
  it("I3/I4/I2/I1 hold across whole DB after the run", async () => {
    expect(sql(`SELECT count(*) FROM orders o WHERE o.paid_at IS NOT NULL AND o.total_cents>0 AND (SELECT count(*) FROM ledger_entries l WHERE l.order_id=o.id AND l.type='payment')<>1`)).toBe("0");
    expect(sql(`SELECT count(*) FROM orders o WHERE o.paid_at IS NOT NULL AND (SELECT count(*) FROM tickets t WHERE t.order_id=o.id) <> (SELECT sum(quantity) FROM order_items i WHERE i.order_id=o.id)`)).toBe("0");
    expect(sql(`SELECT count(*) FROM ledger_entries l JOIN orders o ON o.id=l.order_id WHERE l.type='payment' AND (l.amount_cents<>o.total_cents OR o.paid_at IS NULL)`)).toBe("0");
    expect(sql(`SELECT (SELECT COALESCE(sum(amount_cents),0) FROM ledger_entries WHERE type='payment') - (SELECT COALESCE(sum(total_cents),0) FROM orders WHERE paid_at IS NOT NULL)`)).toBe("0");
    // scoped to this file's ticket types: tests/events.test.ts inserts raw pending orders with hand-set sold_qty (fixture rows)
    const IN = TTS.map((t) => `'${t}'`).join(",");
    expect(sql(`SELECT count(*) FROM ticket_types tt WHERE tt.id IN (${IN}) AND tt.sold_qty <> (SELECT count(*) FROM tickets t WHERE t.ticket_type_id=tt.id AND t.status<>'void')`)).toBe("0");
    expect(sql(`SELECT count(*) FROM ticket_types tt WHERE tt.id IN (${IN}) AND sold_qty + COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.ticket_type_id=tt.id AND o.status='pending' AND o.expires_at>clock_timestamp()),0) > quantity`)).toBe("0");
  });
  it("I5 ledger append-only", async () => {
    let failed = false;
    try { sql(`UPDATE ledger_entries SET amount_cents=amount_cents+1`); } catch { failed = true; }
    expect(failed).toBe(true);
    failed = false;
    try { sql(`DELETE FROM ledger_entries`); } catch { failed = true; }
    expect(failed).toBe(true);
  });
});
