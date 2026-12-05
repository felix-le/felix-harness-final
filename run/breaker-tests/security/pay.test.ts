import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|memberships|\$argon2|password_hash|at \S+ \(/i);
const reg = async () => (await api("POST", "/api/auth/register", { email: uniqueEmail("p"), password: PW, name: "n" })).body.token as string;
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const key = () => "k" + Math.random().toString(36).slice(2);
let A: string, B: string, C: string, S: string, org: any, org2: any, ev: any, tt: any;
const mkOrder = async (token = B, q = 1) => (await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: q }] }, { token, headers: { "idempotency-key": key() } })).body.order;
const pay = (id: string, token: string, card: any = "4242424242424242", extra: any = {}) => api("POST", `/api/orders/${id}/pay`, { card_number: card, ...extra }, { token });

beforeAll(async () => {
  [A, B, C, S] = await Promise.all([reg(), reg(), reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A })).body.org;
  org2 = (await api("POST", "/api/orgs", { name: "C", slug: slug() }, { token: C })).body.org;
  const e = await api("POST", `/api/orgs/${org.id}/events`, { title: "T", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00" }, { token: A });
  ev = e.body.event;
  tt = (await api("POST", `/api/orgs/${org.id}/events/${ev.id}/ticket-types`, { name: "GA", price_cents: 500, quantity: 500 }, { token: A })).body.ticket_type;
  await api("POST", `/api/orgs/${org.id}/events/${ev.id}/publish`, undefined, { token: A });
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("IDOR on orders", () => {
  it("attendee B2 cannot read/pay/cancel B's order: 404, no code leak", async () => {
    const o = await mkOrder(); expect((await pay(o.id, B)).status).toBe(200);
    for (const [m, p, b] of [["GET", ""], ["POST", "/pay", { card_number: "4242424242424242" }], ["POST", "/cancel"]] as any) {
      const r = await api(m, `/api/orders/${o.id}${p}`, b, { token: S });
      expect(r.status).toBe(404); noLeak(r.text); expect(r.text).not.toMatch(/tkt_|holder_email/);
    }
  });
  it("org staff/owner of another org gets 404", async () => {
    const o = await mkOrder();
    expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: C })).status).toBe(404);
  });
  it("owner of event org: read 200, pay/cancel 403 and order untouched", async () => {
    const o = await mkOrder();
    expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: A })).status).toBe(200);
    expect((await pay(o.id, A)).status).toBe(403);
    expect((await api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: A })).status).toBe(403);
    expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: B })).body.order.status).toBe("pending");
  });
  it("no token / junk ids", async () => {
    expect((await api("GET", `/api/orders/ord_x`)).status).toBe(401);
    for (const id of ["ord_x", "' OR 1=1--", "%00", "a".repeat(5000)]) {
      const r = await api("GET", `/api/orders/${encodeURIComponent(id)}`, undefined, { token: B });
      expect(r.status).toBe(404); noLeak(r.text);
    }
  });
});

describe("pay tampering", () => {
  it("amount / status / total fields ignored", async () => {
    const o = await mkOrder();
    const r = await pay(o.id, B, "4242424242424242", { amount_cents: 1, total_cents: 1, status: "refunded", user_id: "usr_x", paid_at: null });
    expect(r.status).toBe(200); expect(r.body.order.total_cents).toBe(500); expect(r.body.order.status).toBe("paid"); expect(r.body.order.user_id).not.toBe("usr_x");
  });
  it("card abuse", async () => {
    const o = await mkOrder();
    const bad: any[] = [4242424242424242, null, [], {}, ["4242424242424242"], "", " ", "4242-4242-4242-4242", "4242 4242 4242 4242", "'; DROP TABLE orders;--", "4".repeat(10000), "4242424242424242\u0000", "4242424242424242 ", "\u0000", true, 0];
    for (const c of bad) {
      const r = await pay(o.id, B, c);
      expect(r.status, JSON.stringify(c).slice(0, 40)).toBe(400); noLeak(r.text);
      expect(r.text).not.toContain("4242424242424242"); 
    }
    expect((await api("POST", `/api/orders/${o.id}/pay`, {}, { token: B })).status).toBe(400);
    expect((await api("POST", `/api/orders/${o.id}/pay`, undefined, { token: B, raw: "{bad" })).status).toBe(400);
    expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: B })).body.order.status).toBe("pending");
  });
  it("decline keeps pending, card number not echoed", async () => {
    const o = await mkOrder(); const r = await pay(o.id, B, "4000000000000002");
    expect(r.status).toBe(402); expect(r.text).not.toContain("4000000000000002");
    const g = await api("GET", `/api/orders/${o.id}`, undefined, { token: B });
    expect(g.body.order.status).toBe("pending"); expect(g.text).not.toContain("4000000000000002");
  });
  it("proto keys in pay body", async () => {
    const o = await mkOrder();
    const r = await api("POST", `/api/orders/${o.id}/pay`, undefined, { token: B, raw: '{"__proto__":{"status":"paid"},"constructor":{"x":1},"card_number":"4242424242424242"}' });
    expect(r.status).toBeLessThan(500);
    expect(({} as any).status).toBeUndefined();
  });
});

describe("races and replay", () => {
  it("20 parallel pay: exactly one 200", async () => {
    const o = await mkOrder();
    const rs = await parallel(20, () => pay(o.id, B));
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
    expect(rs.every((r) => r.status === 200 || r.status === 409)).toBe(true);
  });
  it("pay after cancel and cancel after pay: 409, state unchanged", async () => {
    const o = await mkOrder(); expect((await api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: B })).status).toBe(200);
    expect((await pay(o.id, B)).status).toBe(409);
    expect((await api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: B })).status).toBe(409);
    const o2 = await mkOrder(); await pay(o2.id, B);
    expect((await api("POST", `/api/orders/${o2.id}/cancel`, undefined, { token: B })).status).toBe(409);
    expect((await api("GET", `/api/orders/${o2.id}`, undefined, { token: B })).body.order.status).toBe("paid");
  });
  it("pay vs cancel race: consistent, one wins", async () => {
    const o = await mkOrder();
    const [p, c] = await Promise.all([pay(o.id, B), api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: B })]);
    expect([p.status, c.status].filter((s) => s === 200).length).toBe(1);
    const st = (await api("GET", `/api/orders/${o.id}`, undefined, { token: B })).body.order.status;
    expect(st).toBe(p.status === 200 ? "paid" : "cancelled");
  });
  it("invalid card on non-pending order: 400 before 409", async () => {
    const o = await mkOrder(); await pay(o.id, B);
    expect((await pay(o.id, B, "bad")).status).toBe(400);
  });
});

describe("ledger and lists", () => {
  it("ledger: staff/attendee/other-org denied, mass assignment impossible", async () => {
    expect((await api("GET", `/api/orgs/${org.id}/ledger`, undefined, { token: B })).status).toBe(404);
    expect((await api("GET", `/api/orgs/${org.id}/ledger`, undefined, { token: C })).status).toBe(404);
    expect((await api("GET", `/api/orgs/${org.id}/ledger`)).status).toBe(401);
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      const r = await api(m, `/api/orgs/${org.id}/ledger`, { amount_cents: 99999, type: "payment" }, { token: A });
      expect([404, 405, 400, 403]).toContain(r.status);
    }
    const before = (await api("GET", `/api/orgs/${org.id}/ledger`, undefined, { token: A })).body.summary;
    const o = await mkOrder(); await pay(o.id, B, "4242424242424242", { ledger: [{ amount_cents: 1e9 }], amount_cents: 1e9 });
    const after = (await api("GET", `/api/orgs/${org.id}/ledger`, undefined, { token: A })).body.summary;
    expect(after.gross_cents - before.gross_cents).toBe(500);
    expect(after.net_cents).toBe(after.gross_cents - after.refunded_cents);
  });
  it("org orders list: other org / attendee blocked; cross-org cursor rejected", async () => {
    expect((await api("GET", `/api/orgs/${org.id}/orders`, undefined, { token: C })).status).toBe(404);
    expect((await api("GET", `/api/orgs/${org.id}/orders`, undefined, { token: B })).status).toBe(404);
    const o = await mkOrder();
    const l2 = await api("GET", `/api/orgs/${org2.id}/orders`, undefined, { token: C });
    expect(l2.status).toBe(200); expect(l2.text).not.toContain(o.id);
    const l1 = await api("GET", `/api/orgs/${org.id}/orders?limit=1`, undefined, { token: A });
    expect(l1.body.next_cursor).toBeTruthy();
    const x = await api("GET", `/api/orgs/${org2.id}/orders?cursor=${encodeURIComponent(l1.body.next_cursor)}`, undefined, { token: C });
    expect(x.status).toBe(400);
    const y = await api("GET", `/api/me/orders?cursor=${encodeURIComponent(l1.body.next_cursor)}`, undefined, { token: A });
    expect(y.status).toBe(400);
  });
  it("me/orders only own; limit/cursor injection", async () => {
    const o = await mkOrder(B);
    const mine = await api("GET", `/api/me/orders?limit=100`, undefined, { token: C });
    expect(mine.text).not.toContain(o.id);
    for (const q of ["limit=1;DROP TABLE orders", "limit=-1", "limit=abc", "limit=1.5", "limit=0", "limit=", "limit=1&limit=2", "cursor=' OR 1=1--", "cursor=%00", "cursor=" + "a".repeat(20000), "cursor=eyJzZXEiOjAsInNjb3BlIjoieCJ9", "status=' OR 1=1--", "cursor="]) {
      for (const p of ["/api/me/orders", `/api/orgs/${org.id}/orders`]) {
        const r = await api("GET", `${p}?${q}`, undefined, { token: A });
        expect(r.status, `${p}?${q.slice(0, 30)}`).toBeLessThan(500); noLeak(r.text);
        if (q !== "limit=1;DROP TABLE orders" ) expect([400, 200]).toContain(r.status);
      }
    }
  });
  it("non-owner ticket code not leaked via lists", async () => {
    const o = await mkOrder(B); await pay(o.id, B);
    const r = await api("GET", `/api/me/orders`, undefined, { token: S });
    expect(r.text).not.toMatch(/"code"/); expect(r.text).not.toContain(o.id);
  });
});
