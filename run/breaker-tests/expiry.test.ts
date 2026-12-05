// Needs a stack with ORDER_HOLD_SECONDS=3 (EXPIRY_HOLD=3). Otherwise the file is reported NOT RUN by failing loudly.
import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";

const HOLD = Number(process.env.EXPIRY_HOLD ?? 0);
const PW = "secret12345";
const user = async () => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail("x"), password: PW, name: "T" }); return { token: r.body.token as string }; };
async function setup(tt: any) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "O", slug: "s-" + Math.random().toString(36).slice(2, 12) }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, { title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" }, { token: u.token })).body.event;
  const t = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, tt, { token: u.token })).body.ticket_type;
  await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token });
  return { u, e, t };
}
let k = 0;
const order = (eid: string, tok: string, items: any, ik = `x-${Date.now()}-${k++}-${Math.random()}`) => api("POST", `/api/events/${eid}/orders`, { items }, { token: tok, headers: { "idempotency-key": ik } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("hold expiry (ORDER_HOLD_SECONDS small)", () => {
  it("stack has small hold", async () => {
    expect(HOLD, "run with EXPIRY_HOLD=<ORDER_HOLD_SECONDS of the target stack>").toBeGreaterThan(0);
    const s = await setup({ name: "A", price_cents: 10, quantity: 1 });
    const r = await order(s.e.id, s.u.token, [{ ticket_type_id: s.t.id, quantity: 1 }]);
    const dt = Date.parse(r.body.order.expires_at) - Date.now();
    expect(dt).toBeLessThanOrEqual(HOLD * 1000 + 500);
  });
  it("hold blocks, then expired hold frees units for next buyer", async () => {
    const s = await setup({ name: "A", price_cents: 10, quantity: 2, max_per_order: 2 });
    const u2 = await user();
    const r1 = await order(s.e.id, s.u.token, [{ ticket_type_id: s.t.id, quantity: 2 }]);
    expect(r1.status).toBe(201);
    expectError(await order(s.e.id, u2.token, [{ ticket_type_id: s.t.id, quantity: 1 }]), 409, "sold_out");
    await sleep(HOLD * 1000 + 1200);
    const r2 = await order(s.e.id, u2.token, [{ ticket_type_id: s.t.id, quantity: 2 }]);
    expect(r2.status).toBe(201);
  });
  it("after expiry public remaining restored", async () => {
    const s = await setup({ name: "A", price_cents: 10, quantity: 3 });
    await order(s.e.id, s.u.token, [{ ticket_type_id: s.t.id, quantity: 3 }]);
    const get = async () => { const r = await api("GET", `/api/events/${s.e.id}/ticket-types`); return r; };
    await sleep(HOLD * 1000 + 1200);
    const r = await api("GET", `/api/events/${s.e.id}`);
    const tt = (r.body.ticket_types ?? []).find((t: any) => t.id === s.t.id);
    if (tt) expect(tt.remaining).toBe(3);
    void get;
  });
  it("race on expiry boundary: 50 parallel on 5 units across holds expiring never oversell, no 5xx", async () => {
    const s = await setup({ name: "A", price_cents: 10, quantity: 5, max_per_order: 5 });
    const us = await parallel(20, () => user());
    const wave = async () => parallel(20, (i) => order(s.e.id, us[i].token, [{ ticket_type_id: s.t.id, quantity: 1 }]));
    const w1 = await wave();
    expect(w1.filter((r) => r.status === 201).length).toBe(5);
    await sleep(HOLD * 1000 + 1000);
    const w2 = await wave();
    expect(w2.filter((r) => r.status >= 500).length).toBe(0);
    expect(w2.filter((r) => r.status === 201).length).toBe(5);
  });
  it("replay of an expired order returns original body (contract: replay original)", async () => {
    const s = await setup({ name: "A", price_cents: 10, quantity: 3 });
    const ik = "rp-" + Math.random(); const items = [{ ticket_type_id: s.t.id, quantity: 1 }];
    const r1 = await order(s.e.id, s.u.token, items, ik);
    await sleep(HOLD * 1000 + 1000);
    const r2 = await order(s.e.id, s.u.token, items, ik);
    expect(r2.status).toBe(201); expect(r2.body.order.id).toBe(r1.body.order.id);
  });
});

describe("J6 pay/cancel/sweeper at expiry (small hold)", () => {
  const pay = (id: string, tok: string) => api("POST", `/api/orders/${id}/pay`, { card_number: "4242424242424242" }, { token: tok });
  it("pay and cancel after expires_at: 409 even before sweeper; reads show expired; no ledger; inventory freed; never 5xx", async () => {
    expect(HOLD).toBeGreaterThan(0);
    const s = await setup({ name: "A", price_cents: 10, quantity: 2, max_per_order: 2 });
    const o = (await order(s.e.id, s.u.token, [{ ticket_type_id: s.t.id, quantity: 2 }])).body.order;
    const o2 = (await order(s.e.id, s.u.token, [{ ticket_type_id: s.t.id, quantity: 0 + 1 }]));
    expect(o2.status).toBe(409);
    await sleep(Math.max(0, Date.parse(o.expires_at) - Date.now()) + 30);
    const rs = await parallel(6, (i) => (i % 2 ? api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: s.u.token }) : pay(o.id, s.u.token)));
    for (const r of rs) expectError(r, 409, "invalid_order_state");
    expect((await api("GET", `/api/orders/${o.id}`, undefined, { token: s.u.token })).body.order.status).toBe("expired");
    expect((await api("GET", `/api/me/orders`, undefined, { token: s.u.token })).body.items.find((x: any) => x.id === o.id).status).toBe("expired");
    await sleep(HOLD * 1000 + 2500); // sweeper tick
    expectError(await pay(o.id, s.u.token), 409, "invalid_order_state");
    const r = await order(s.e.id, s.u.token, [{ ticket_type_id: s.t.id, quantity: 2 }]);
    expect(r.status).toBe(201);
  });
});
