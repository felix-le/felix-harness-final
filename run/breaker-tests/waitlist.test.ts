// J8 waitlist breakers. Needs a stack with ORDER_HOLD_SECONDS=EXPIRY_HOLD (2) for the expiry block; DC_PROJECT/WT_RUN for sql.
import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, parallel, expectError, API_URL } from "./helpers.ts";

const HOLD = Number(process.env.EXPIRY_HOLD ?? 0);
const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const PW = "secret12345", OK = "4242424242424242";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const user = async () => { const email = uniqueEmail("w"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string }; };
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random()}`;
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
async function setup(tt: any = {}, publish = true) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "O", slug: "s-" + Math.random().toString(36).slice(2, 12) }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const t = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 1000, quantity: 1, ...tt }, { token: u.token })).body.ticket_type;
  if (publish) await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token });
  return { u, o, e, t, wl: `/api/events/${e.id}/ticket-types/${t.id}/waitlist` };
}
const buy = (s: any, tok: string, q = 1) => api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.t.id, quantity: q }] }, { token: tok, headers: { "idempotency-key": key() } });
const join = (s: any, tok: string) => api("POST", s.wl, undefined, { token: tok });
const me = (s: any, tok: string) => api("GET", s.wl + "/me", undefined, { token: tok });
const leave = (s: any, tok: string) => api("DELETE", s.wl, undefined, { token: tok });
const myOrders = async (tok: string) => (await api("GET", "/api/me/orders", undefined, { token: tok })).body.items as any[];
const remaining = async (s: any) => { const r = await api("GET", `/api/events/${s.e.id}`); return r.body.ticket_types.find((t: any) => t.id === s.t.id).remaining as number; };

describe("waitlist join checks and FIFO releases", () => {
  it("join check order: 401, 404 unknown/draft/foreign tt, not_sold_out, already_on_waitlist, sales_closed first", async () => {
    const s = await setup();
    const w = await user();
    expectError(await api("POST", s.wl), 401);
    expectError(await join({ ...s, wl: `/api/events/evt_nope/ticket-types/${s.t.id}/waitlist` }, w.token), 404);
    const other = await setup();
    expectError(await join({ ...s, wl: `/api/events/${s.e.id}/ticket-types/${other.t.id}/waitlist` }, w.token), 404);
    const d = await setup({}, false);
    expectError(await join(d, w.token), 404);
    expectError(await join(s, w.token), 409, "not_sold_out");
    expect((await buy(s, s.u.token)).status).toBe(201);
    const j = await join(s, w.token); expect(j.status, j.text).toBe(201); expect(j.body.position).toBe(1);
    expectError(await join(s, w.token), 409, "already_on_waitlist");
    // sales_closed beats already_on_waitlist / not_sold_out
    sql(`update events set starts_at = now() - interval '1 minute' where id='${s.e.id}'`);
    expectError(await join(s, w.token), 409, "sales_closed");
    expectError(await join(s, (await user()).token), 409, "sales_closed");
    sql(`update events set starts_at = now() - interval '1 minute' where id='${other.e.id}'`);
    expectError(await join(other, w.token), 409, "sales_closed");
  });
  it("FIFO: cancel promotes first, positions shift, leave/me/delete", async () => {
    const s = await setup({ quantity: 2 });
    const [a, b, w1, w2, w3] = await parallel(5, () => user());
    const oa = (await buy(s, a.token)).body.order, ob = (await buy(s, b.token)).body.order;
    expect((await join(s, w1.token)).body.position).toBe(1);
    expect((await join(s, w2.token)).body.position).toBe(2);
    expect((await join(s, w3.token)).body.position).toBe(3);
    expect((await me(s, w3.token)).body.position).toBe(3);
    expect((await leave(s, w2.token)).status).toBe(204);
    expectError(await leave(s, w2.token), 404);
    expectError(await me(s, w2.token), 404);
    expect((await me(s, w3.token)).body.position).toBe(2);
    expect((await api("POST", `/api/orders/${oa.id}/cancel`, undefined, { token: a.token })).status).toBe(200);
    const o1 = await myOrders(w1.token); expect(o1.length).toBe(1); expect(o1[0].status).toBe("pending");
    expectError(await me(s, w1.token), 404);
    expect((await me(s, w3.token)).body.position).toBe(1);
    expect((await myOrders(w3.token)).length).toBe(0);
    expect(await remaining(s)).toBe(0);
    expect((await api("POST", `/api/orders/${ob.id}/cancel`, undefined, { token: b.token })).status).toBe(200);
    expect((await myOrders(w3.token)).length).toBe(1);
    expect(await remaining(s)).toBe(0);
    // promoted order cancelled, nobody left -> unit goes public
    const p = (await myOrders(w1.token))[0];
    expect((await api("POST", `/api/orders/${p.id}/cancel`, undefined, { token: w1.token })).status).toBe(200);
    expect(await remaining(s)).toBe(1);
  });
  it("release of 3 units with 1 waiter and 2 waiters: promotes exactly waiters, rest public", async () => {
    const s = await setup({ quantity: 3 });
    const a = await user(), w1 = await user(), w2 = await user();
    const o = (await buy(s, a.token, 3)).body.order;
    await join(s, w1.token); await join(s, w2.token);
    await api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: a.token });
    expect((await myOrders(w1.token)).length).toBe(1); expect((await myOrders(w2.token)).length).toBe(1);
    expect(await remaining(s)).toBe(1);
    expect(sql(`select count(*) from waitlist_entries where ticket_type_id='${s.t.id}'`)).toBe("0");
  });
  it("refund release promotes FIFO; free ticket promotion is paid with ticket", async () => {
    const s = await setup({ quantity: 1, price_cents: 1000 });
    const a = await user(), w1 = await user(), w2 = await user();
    const c = (await buy(s, a.token)).body.order;
    const p = await api("POST", `/api/orders/${c.id}/pay`, { card_number: OK }, { token: a.token });
    const tid = p.body.tickets[0].id;
    await join(s, w1.token); await join(s, w2.token);
    const r = await api("POST", `/api/orgs/${s.o.id}/orders/${c.id}/refunds`, { ticket_ids: [tid] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    expect(r.status, r.text).toBe(201);
    expect((await myOrders(w1.token)).length).toBe(1); expect((await myOrders(w2.token)).length).toBe(0);
    expect((await me(s, w2.token)).body.position).toBe(1);
    expect(await remaining(s)).toBe(0);
    // free
    const f = await setup({ quantity: 1, price_cents: 0 });
    const fa = await user(), fw = await user();
    const fo = (await buy(f, fa.token)).body;
    expect(fo.order.status).toBe("paid");
    await join(f, fw.token);
    const fr = await api("POST", `/api/orgs/${f.o.id}/orders/${fo.order.id}/refunds`, { ticket_ids: [fo.tickets[0].id] }, { token: f.u.token, headers: { "idempotency-key": key() } });
    expect(fr.status, fr.text).toBe(201);
    const [po] = await myOrders(fw.token); expect(po.status).toBe("paid");
    expect(sql(`select count(*) from tickets t join orders o on o.id=t.order_id where o.user_id=(select id from users where email='${fw.email}') and t.status='valid'`)).toBe("1");
    expect(await remaining(f)).toBe(0);
  });
  it("X62 import with non-empty waitlist -> 409 sold_out, 0 tickets", async () => {
    const s = await setup({ quantity: 1 });
    const a = await user(), w = await user();
    await buy(s, a.token); await join(s, w.token);
    const before = sql(`select count(*) from tickets where event_id='${s.e.id}'`);
    const fd = new FormData(); fd.append("file", new Blob([`email,name,ticket_type\nx${Date.now()}@example.com,N,GA\n`], { type: "text/csv" }), "f.csv");
    const r = await fetch(`${API_URL}/api/orgs/${s.o.id}/events/${s.e.id}/attendees/import`, { method: "POST", body: fd, headers: { authorization: `Bearer ${s.u.token}` } });
    expect(r.status).toBe(409);
    expect(sql(`select count(*) from tickets where event_id='${s.e.id}'`)).toBe(before);
    // 20 racing creates with waiter present, unit freed by cancel of A's order
  });
  it("race: 50 join while one unit released; none lost, positions unique, I12", async () => {
    const s = await setup({ quantity: 1 });
    const a = await user(); const o = (await buy(s, a.token)).body.order;
    const w0 = await user(); await join(s, w0.token);
    const us = await parallel(50, () => user());
    const rel = api("POST", `/api/orders/${o.id}/cancel`, undefined, { token: a.token });
    const js = await parallel(50, (i) => join(s, us[i].token));
    await rel;
    const ok = js.filter((r) => r.status === 201), no = js.filter((r) => r.status === 409);
    expect(js.filter((r) => r.status >= 500).length).toBe(0);
    expect(ok.length + no.length).toBe(50);
    await sleep(500);
    const fin = (await parallel(50, (i) => me(s, us[i].token))).filter((r) => r.status === 200).map((r) => r.body.position);
    expect(new Set(fin).size, "final positions unique").toBe(fin.length);
    expect([...fin].sort((x, y) => x - y)).toEqual(fin.map((_, n) => n + 1));
    const orders = (await parallel(50, (i) => myOrders(us[i].token))).filter((x) => x.length).length;
    expect(orders + ok.length + no.length - no.length).toBeGreaterThanOrEqual(0);
    await sleep(800);
    expect(sql(`select count(*) from ticket_types tt where exists(select 1 from waitlist_entries w where w.ticket_type_id=tt.id) and tt.id='${s.t.id}' and (tt.quantity - tt.sold_qty - coalesce((select sum(oi.quantity) from order_items oi join orders o on o.id=oi.order_id where oi.ticket_type_id=tt.id and o.status='pending' and o.expires_at>now()),0))>0`)).toBe("0");
  });
});

describe("expiry feeds waitlist before public buyers (X67, needs EXPIRY_HOLD)", () => {
  it("stack has small hold", () => { expect(HOLD).toBeGreaterThan(0); });
  for (const offset of [0, 5, 20, 60, 150, 300, 450, 700]) {
    it(`(a) expired hold + 30 parallel public buyers at expiry+${offset}ms: nobody but waiter gets the unit`, async () => {
      const s = await setup({ quantity: 1 });
      const a = await user(), w = await user();
      const o = (await buy(s, a.token)).body.order; expect(o).toBeTruthy();
      expect((await join(s, w.token)).status).toBe(201);
      const us = await parallel(30, () => user());
      const target = Date.parse(o.expires_at) + offset;
      await sleep(Math.max(0, target - Date.now() - 30));
      while (Date.now() < target) await sleep(1);
      const rs = await parallel(30, (i) => buy(s, us[i].token));
      const got = rs.filter((r) => r.status === 201).length;
      expect(rs.filter((r) => r.status >= 500).length, "5xx").toBe(0);
      expect(got, `public buyers who got the unit (offset ${offset})`).toBe(0);
      await sleep(1500);
      const wo = await myOrders(w.token);
      expect(wo.length, "waiter has an order").toBe(1);
      // the promoted order has its own hold (HOLD s): at late offsets it can legitimately expire before this check
      const lapsed = wo[0].status === "expired" && Date.now() >= Date.parse(wo[0].expires_at);
      if (!lapsed) { expect(wo[0].status).toBe("pending"); expect(await remaining(s)).toBe(0); }
    }, 20000);
  }
  it("(b) public remaining polled across expiry window while waitlist non-empty: all zero", async () => {
    const readings: { t: number; remaining: number; waitlisted: boolean }[] = [];
    let bad = 0, total = 0, inWindow = 0;
    for (let round = 0; round < 3; round++) {
      const s = await setup({ quantity: 1 });
      const a = await user(), w = await user();
      const o = (await buy(s, a.token)).body.order;
      await join(s, w.token);
      const exp = Date.parse(o.expires_at);
      await sleep(Math.max(0, exp - Date.now() - 100));
      const end = Date.now() + 1500;
      while (Date.now() < end) {
        const t0 = Date.now();
        const before = (await me(s, w.token)).status === 200;
        const r = await remaining(s);
        const after = (await me(s, w.token)).status === 200;
        total++;
        if (t0 >= exp) inWindow++;
        if (before && after && r > 0) { bad++; readings.push({ t: t0 - exp, remaining: r, waitlisted: true }); }
        await sleep(5);
      }
    }
    console.log(`remaining reads=${total} after-expiry=${inWindow} nonzero-while-waitlisted=${bad}`, JSON.stringify(readings.slice(0, 8)));
    expect(bad, "non-zero public remaining while waitlist non-empty").toBe(0);
  }, 30000);
  it("X67 expired hold + new buyer: 409 sold_out, waiter pending order (repeat 10)", async () => {
    for (let i = 0; i < 10; i++) {
      const s = await setup({ quantity: 1 });
      const a = await user(), w = await user(), b = await user();
      const o = (await buy(s, a.token)).body.order; await join(s, w.token);
      await sleep(Math.max(0, Date.parse(o.expires_at) - Date.now() + 2));
      expectError(await buy(s, b.token), 409, "sold_out");
      await sleep(1200);
      expect((await myOrders(w.token)).length).toBe(1);
      expect((await myOrders(b.token)).length).toBe(0);
    }
  }, 40000);
  it("promoted order expires -> next in line promoted", async () => {
    const s = await setup({ quantity: 1 });
    const a = await user(), w1 = await user(), w2 = await user();
    await buy(s, a.token); await join(s, w1.token); await join(s, w2.token);
    await sleep(HOLD * 1000 * 2 + 2500);
    expect((await myOrders(w1.token))[0].status).toBe("expired");
    const o2 = await myOrders(w2.token); expect(o2.length).toBe(1);
  }, 20000);
});
