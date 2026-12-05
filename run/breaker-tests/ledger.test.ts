import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";
import { execSync } from "node:child_process";

const PW = "secret12345", OK = "4242424242424242";
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("l"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const cnt = (q: string) => Number(sql(q));
let k = 0;
const key = () => `k-${Date.now()}-${k++}-${Math.random()}`;
async function setup(price = 1000, qty = 200) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const tt = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: price, quantity: qty }, { token: u.token })).body.ticket_type;
  await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token });
  const staff = await user();
  await api("POST", `/api/orgs/${o.id}/members`, { email: staff.email, role: "staff" }, { token: u.token });
  return { u, o, e, tt, staff };
}
async function paid(s: any, q = 1) {
  const c = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tt.id, quantity: q }] }, { token: s.u.token, headers: { "idempotency-key": key() } });
  if (c.body.order.status === "paid") return { order: c.body.order, tickets: c.body.tickets as any[] };
  const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: OK }, { token: s.u.token });
  expect(p.status, p.text).toBe(200);
  return { order: p.body.order, tickets: p.body.tickets as any[] };
}
const refund = (s: any, orderId: string, ids: string[]) =>
  api("POST", `/api/orgs/${s.o.id}/orders/${orderId}/refunds`, { ticket_ids: ids }, { token: s.u.token, headers: { "idempotency-key": key() } });
const ledger = (s: any, q = "", tok?: string, org?: string) => api("GET", `/api/orgs/${org ?? s.o.id}/ledger${q}`, undefined, { token: tok ?? s.u.token });

describe("ledger access", () => {
  it("401, 403 staff, 404 stranger/unknown/malformed org, no cross-org data", async () => {
    const s = await setup(); await paid(s); const x = await user(); const s2 = await setup(); await paid(s2, 2);
    expectError(await ledger(s, "", "bad-token"), 401);
    expectError(await api("GET", `/api/orgs/${s.o.id}/ledger`), 401);
    expectError(await ledger(s, "", s.staff.token), 403);
    expectError(await ledger(s, "?limit=abc", s.staff.token), 403);
    expectError(await ledger(s, "", x.token), 404);
    expectError(await ledger(s, "?limit=abc", x.token), 404);
    expectError(await ledger(s, "", s2.u.token), 404);
    expectError(await ledger(s, "", undefined, "org_AAAAAAAAAAAAAAAAAAAAAA"), 404);
    expectError(await ledger(s, "", undefined, "a.b"), 404);
    const l = await ledger(s);
    expect(l.status).toBe(200);
    expect(l.body.items.length).toBe(1);
    expect(l.body.summary.gross_cents).toBe(1000);
  });
  it("400 on bad limit / cursor", async () => {
    const s = await setup(); await paid(s);
    for (const q of ["?limit=0", "?limit=-1", "?limit=abc", "?limit=", "?limit=1.5", "?limit=1&limit=2", "?cursor=", "?cursor=garbage", "?cursor=" + "A".repeat(500)]) {
      const r = await ledger(s, q);
      expect(r.status, q).toBe(400); expect(r.body.error.code).toBe("validation_error");
    }
    expect((await ledger(s, "?limit=1000")).status).toBe(200);
  });
});

describe("ledger content", () => {
  it("empty ledger: zero summary, null cursor", async () => {
    const s = await setup();
    const l = await ledger(s);
    expect(l.status).toBe(200);
    expect(l.body.items).toEqual([]); expect(l.body.next_cursor).toBeNull();
    expect(l.body.summary).toMatchObject({ gross_cents: 0, refunded_cents: 0, net_cents: 0 });
  });
  it("entry shape, oldest first, summary balance = payments - refunds at every step", async () => {
    const s = await setup(250);
    const a = await paid(s, 3), b = await paid(s, 2);
    const chk = async (g: number, r: number) => {
      const l = await ledger(s);
      expect(l.body.summary).toMatchObject({ gross_cents: g, refunded_cents: r, net_cents: g - r });
      const pay = l.body.items.filter((i: any) => i.type === "payment").reduce((x: number, i: any) => x + i.amount_cents, 0);
      const ref = l.body.items.filter((i: any) => i.type === "refund").reduce((x: number, i: any) => x + i.amount_cents, 0);
      expect([pay, ref]).toEqual([g, r]);
    };
    await chk(1250, 0);
    expect((await refund(s, a.order.id, [a.tickets[0].id])).status).toBe(201); await chk(1250, 250);
    expect((await refund(s, b.order.id, b.tickets.map((t) => t.id))).status).toBe(201); await chk(1250, 750);
    expect((await refund(s, a.order.id, [a.tickets[1].id, a.tickets[2].id])).status).toBe(201); await chk(1250, 1250);
    const l = await ledger(s);
    expect(l.body.items.length).toBe(5);
    for (const i of l.body.items) {
      expect(Object.keys(i).sort()).toEqual(["amount_cents", "created_at", "id", "order_id", "type"]);
      expect(i.id).toMatch(/^led_/); expect(Number.isInteger(i.amount_cents)).toBe(true);
      expect(i.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    }
    expect(l.body.items.map((i: any) => i.type)).toEqual(["payment", "payment", "refund", "refund", "refund"]);
    const ts = l.body.items.map((i: any) => i.created_at); expect([...ts].sort()).toEqual(ts);
    // pending/cancelled orders never reach the ledger
    const c = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tt.id, quantity: 1 }] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    await chk(1250, 1250);
    await api("POST", `/api/orders/${c.body.order.id}/cancel`, undefined, { token: s.u.token });
    await chk(1250, 1250);
  });
  it("summary is for the whole ledger, not the page; cursor pagination is stable and complete", async () => {
    const s = await setup(100);
    for (let i = 0; i < 7; i++) await paid(s, 1);
    const full = (await ledger(s)).body;
    expect(full.items.length).toBe(7);
    const seen: string[] = []; let cur: string | null = null; let pages = 0;
    do {
      const r: any = await ledger(s, `?limit=3${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`);
      expect(r.status).toBe(200);
      expect(r.body.summary).toMatchObject({ gross_cents: 700, refunded_cents: 0, net_cents: 700 });
      seen.push(...r.body.items.map((i: any) => i.id)); cur = r.body.next_cursor; pages++;
      expect(pages).toBeLessThan(10);
    } while (cur);
    expect(pages).toBe(3);
    expect(seen).toEqual(full.items.map((i: any) => i.id));
    // exactly limit rows: null cursor
    const e = await ledger(s, "?limit=7"); expect(e.body.next_cursor).toBeNull();
    const e6 = await ledger(s, "?limit=6"); expect(e6.body.next_cursor).not.toBeNull();
    // new entry after a cursor is issued shows on the next page, not duplicated
    const p1 = await ledger(s, "?limit=7"); await paid(s, 1);
    const p2 = await ledger(s, `?limit=7&cursor=${encodeURIComponent(e6.body.next_cursor)}`);
    expect(p2.body.items.length).toBe(2);
    expect(p1.body.items.length).toBe(7);
  });
  it("cursor tampered, from another org, or from another list is 400", async () => {
    const s = await setup(100); const s2 = await setup(100);
    for (let i = 0; i < 3; i++) { await paid(s, 1); await paid(s2, 1); }
    const c1 = (await ledger(s, "?limit=1")).body.next_cursor as string;
    const c2 = (await ledger(s2, "?limit=1")).body.next_cursor as string;
    expect(c1).toBeTruthy();
    expectError(await ledger(s, `?cursor=${encodeURIComponent(c2)}`), 400, "validation_error");
    expectError(await ledger(s, `?cursor=${encodeURIComponent(c1.slice(0, -2) + (c1.endsWith("AA") ? "BB" : "AA"))}`), 400, "validation_error");
    const orgs = await api("GET", "/api/orgs?limit=1", undefined, { token: s.u.token });
    const oc = await api("GET", `/api/orgs/${s.o.id}/orders?limit=1`, undefined, { token: s.u.token });
    for (const other of [orgs.body.next_cursor, oc.body.next_cursor].filter(Boolean)) expectError(await ledger(s, `?cursor=${encodeURIComponent(other)}`), 400);
    expect((await ledger(s, `?cursor=${encodeURIComponent(c1)}`)).status).toBe(200);
  });
  it("ledger is isolated per org and per owner", async () => {
    const s = await setup(100), s2 = await setup(300);
    await paid(s, 1); await paid(s2, 2);
    expect((await ledger(s)).body.summary.gross_cents).toBe(100);
    expect((await ledger(s2)).body.summary.gross_cents).toBe(600);
  });
  it("balance holds after racing refunds on many orders; ledger refunded equals refunds table", async () => {
    const s = await setup(100); const os = [] as any[];
    for (let i = 0; i < 5; i++) os.push(await paid(s, 4));
    const rs = await parallel(60, (i) => { const o = os[i % 5]; return refund(s, o.order.id, [o.tickets[i % 4].id, o.tickets[(i + 1) % 4].id]); });
    for (const r of rs) expect([201, 409]).toContain(r.status);
    const l = await ledger(s);
    expect(l.body.summary.gross_cents).toBe(2000);
    expect(l.body.summary.net_cents).toBe(l.body.summary.gross_cents - l.body.summary.refunded_cents);
    const voided = cnt(`select count(*) from tickets t join orders o on o.id=t.order_id where o.org_id='${s.o.id}' and t.status='void'`);
    expect(l.body.summary.refunded_cents).toBe(voided * 100);
    expect(l.body.summary.refunded_cents).toBeLessThanOrEqual(l.body.summary.gross_cents);
    expect(cnt(`select coalesce(sum(amount_cents),0) from refunds where org_id='${s.o.id}'`)).toBe(l.body.summary.refunded_cents);
  });
});

describe("invariant queries (R103), whole database", () => {
  it("I2 sold_qty = live tickets; I3 one payment per paid order; I4 balances; refunds consistent", async () => {
    const s = await setup(100); const a = await paid(s, 3); await refund(s, a.order.id, [a.tickets[0].id]);
    // retry: other test files may hold a transient SQL-made state (test isolation, step 7)
    let i2 = "x"; for (let n = 0; n < 8 && i2 !== ""; n++) { i2 = sql(`SELECT tt.id FROM ticket_types tt WHERE tt.sold_qty <> (SELECT count(*) FROM tickets t WHERE t.ticket_type_id=tt.id AND t.status<>'void')`); if (i2 !== "") await new Promise((r) => setTimeout(r, 400)); }
    expect(i2).toBe("");
    expect(sql(`SELECT o.id FROM orders o WHERE o.paid_at IS NOT NULL AND o.total_cents>0 AND (SELECT count(*) FROM ledger_entries l WHERE l.order_id=o.id AND l.type='payment')<>1`)).toBe("");
    expect(sql(`SELECT o.org_id FROM orders o GROUP BY o.org_id HAVING COALESCE(sum(o.total_cents) FILTER (WHERE o.paid_at IS NOT NULL),0) <> (SELECT COALESCE(sum(amount_cents),0) FROM ledger_entries l WHERE l.org_id=o.org_id AND l.type='payment')`)).toBe("");
    // refund rows vs ledger entries vs refund_tickets vs ticket prices
    expect(sql(`SELECT r.id FROM refunds r WHERE r.amount_cents <> (SELECT COALESCE(sum(t.refunded_cents),0) FROM refund_tickets rt JOIN tickets t ON t.id=rt.ticket_id WHERE rt.refund_id=r.id)`)).toBe("");
    expect(sql(`SELECT r.id FROM refunds r WHERE (SELECT count(*) FROM ledger_entries l WHERE l.refund_id=r.id AND l.type='refund' AND l.amount_cents=r.amount_cents)<>1`)).toBe("");
    expect(sql(`SELECT rt.ticket_id FROM refund_tickets rt JOIN tickets t ON t.id=rt.ticket_id WHERE t.status='valid'`)).toBe("");
    expect(sql(`SELECT ticket_id FROM refund_tickets GROUP BY ticket_id HAVING count(*)>1`)).toBe("");
    // refunded sum per paid order never exceeds paid
    expect(sql(`SELECT o.id FROM orders o WHERE o.total_cents < (SELECT COALESCE(sum(amount_cents),0) FROM ledger_entries l WHERE l.order_id=o.id AND l.type='refund')`)).toBe("");
    // order status coherent with tickets
    expect(sql(`SELECT o.id FROM orders o WHERE o.status='refunded' AND EXISTS (SELECT 1 FROM tickets t WHERE t.order_id=o.id AND t.status<>'void')`)).toBe("");
    expect(sql(`SELECT o.id FROM orders o WHERE o.status='partially_refunded' AND (NOT EXISTS (SELECT 1 FROM tickets t WHERE t.order_id=o.id AND t.status<>'void') OR NOT EXISTS (SELECT 1 FROM tickets t WHERE t.order_id=o.id AND t.status='void'))`)).toBe("");
    expect(sql(`SELECT o.id FROM orders o WHERE o.status='paid' AND EXISTS (SELECT 1 FROM tickets t WHERE t.order_id=o.id AND t.status='void')`)).toBe("");
  });
  it("I5 ledger append-only at DB level", async () => {
    const s = await setup(100); await paid(s, 1);
    for (const q of ["update ledger_entries set amount_cents=1", "delete from ledger_entries"]) {
      expect(() => sql(q + ` where org_id='${s.o.id}'`)).toThrow();
    }
    expect((await ledger(s)).body.summary.gross_cents).toBe(100);
  });
});
