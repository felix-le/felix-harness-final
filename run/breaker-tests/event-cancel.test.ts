// J13 breakers: event cancel + cascade. Needs DC_PROJECT / WT_RUN for sql.
import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, parallel, expectError, API_URL } from "./helpers.ts";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const n = (q: string) => Number(sql(q));
const PW = "secret12345", OK = "4242424242424242";
const slug = () => "c-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("c"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
async function setup(prices = [700, 0, 300], qtys = [50, 50, 2]) {
  const u = await user(), staff = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
  await api("POST", `/api/orgs/${o.id}/members`, { email: staff.email, role: "staff" }, { token: u.token });
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const tts: any[] = [];
  for (let i = 0; i < prices.length; i++) tts.push((await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "T" + i, price_cents: prices[i], quantity: qtys[i], max_per_order: 100 }, { token: u.token })).body.ticket_type);
  expect((await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token })).status).toBe(200);
  const base = `/api/orgs/${o.id}/events/${e.id}`;
  return { u, staff, o, e, tts, base, cancel: (tok: string | undefined = u.token) => api("POST", `${base}/cancel`, undefined, { token: tok }) };
}
const order = (s: any, items: [number, number][], buyer = s.u, pay = true) => api("POST", `/api/events/${s.e.id}/orders`, { items: items.map(([i, q]) => ({ ticket_type_id: s.tts[i].id, quantity: q })) }, { token: buyer.token, headers: { "idempotency-key": key() } })
  .then(async (c) => { if (c.status !== 201) throw new Error("order " + c.text); if (c.body.order.status === "pending" && pay) { const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: OK }, { token: buyer.token }); if (p.status !== 200) throw new Error("pay " + p.text); return p.body; } return c.body; });
const up = async (method: string, path: string, token: string, content: Uint8Array | string, field = "file") => {
  const fd = new FormData(); fd.append(field, new Blob([content as any]), "f.bin");
  const r = await fetch(API_URL + path, { method, body: fd, headers: { authorization: `Bearer ${token}` } }); const text = await r.text(); let body: any; try { body = JSON.parse(text); } catch {} return { status: r.status, body, text, headers: r.headers };
};
const png = () => { const b = Buffer.alloc(100, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b; };
const ledgerOk = (orgId: string) => {
  expect(n(`select coalesce(sum(amount_cents),0) from ledger_entries where org_id='${orgId}' and type='payment'`)).toBe(n(`select coalesce(sum(total_cents),0) from orders where org_id='${orgId}' and paid_at is not null`));
  expect(n(`select coalesce(sum(amount_cents),0) from ledger_entries where org_id='${orgId}' and type='refund'`)).toBe(n(`select coalesce(sum(price_cents),0) from tickets t join orders o on o.id=t.order_id where o.org_id='${orgId}' and o.total_cents>0 and t.status='void'`));
};
const invariants = (eid: string) => {
  expect(n(`select count(*) from tickets where event_id='${eid}' and status<>'void'`)).toBe(0);
  expect(n(`select count(*) from orders where event_id='${eid}' and status in ('pending','paid','partially_refunded')`)).toBe(0);
  expect(n(`select count(*) from waitlist_entries w join ticket_types t on t.id=w.ticket_type_id where t.event_id='${eid}'`)).toBe(0);
  expect(n(`select count(*) from ticket_types where event_id='${eid}' and sold_qty<>0`)).toBe(0);
};

describe("cancel access / state", () => {
  it("401, 404 non-member/unknown/malformed/wrong org, 403 staff (nothing changes), 200 owner, 409 second", async () => {
    const s = await setup(); const x = await user(); const s2 = await setup();
    const t = (await order(s, [[0, 1]])).tickets[0];
    expectError(await api("POST", `${s.base}/cancel`), 401);
    expectError(await s.cancel(x.token), 404);
    expectError(await api("POST", `/api/orgs/${s.o.id}/events/evt_AAAAAAAAAAAAAAAAAAAAAA/cancel`, undefined, { token: s.u.token }), 404);
    expectError(await api("POST", `/api/orgs/${s.o.id}/events/a.b/cancel`, undefined, { token: s.u.token }), 404);
    expectError(await api("POST", `/api/orgs/${s2.o.id}/events/${s.e.id}/cancel`, undefined, { token: s2.u.token }), 404);
    expectError(await api("POST", `/api/orgs/${s2.o.id}/events/${s.e.id}/cancel`, undefined, { token: s.u.token }), 404);
    expectError(await s.cancel(s.staff.token), 403);
    expect(sql(`select status from events where id='${s.e.id}'`)).toBe("published");
    expect(sql(`select status from tickets where id='${t.id}'`)).toBe("valid");
    const r = await s.cancel(); expect(r.status, r.text).toBe(200);
    expect(r.body.event.status).toBe("cancelled"); expect(r.body.event.id).toBe(s.e.id);
    expectError(await s.cancel(), 409, "event_cancelled");
    expectError(await s.cancel(s.staff.token), 403);
    // draft event can be cancelled? (contract silent) must not 5xx
    const d = (await api("POST", `/api/orgs/${s.o.id}/events`, EV, { token: s.u.token })).body.event;
    const rd = await api("POST", `/api/orgs/${s.o.id}/events/${d.id}/cancel`, undefined, { token: s.u.token });
    expect(rd.status).toBeLessThan(500);
  });
});

describe("cascade", () => {
  it("tickets void incl checked-in/comp; refunds, ledger, webhooks, orders, waitlist, sold_qty", async () => {
    const s = await setup();
    const hook = await api("POST", `/api/orgs/${s.o.id}/webhooks`, { url: "http://example.com/h", events: ["order.refunded", "event.cancelled"] }, { token: s.u.token });
    const A = await order(s, [[0, 3]]);                       // 2100 paid, one partially refunded
    const rf = await api("POST", `/api/orgs/${s.o.id}/orders/${A.order.id}/refunds`, { ticket_ids: [A.tickets[0].id] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    expect(rf.status, rf.text).toBe(201);
    const B = await order(s, [[0, 2], [2, 1]]);               // 1700 incl. one S, one checked in
    expect((await api("POST", `${s.base}/check-in`, { code: B.tickets[0].code }, { token: s.staff.token })).status).toBe(200);
    const C = await order(s, [[1, 2]]);                       // free
    const D = await order(s, [[0, 1]], s.u, false);           // pending
    expect(D.order.status).toBe("pending");
    const E = await order(s, [[2, 1]]);                       // sells S out
    const w = await user();
    expect((await api("POST", `/api/events/${s.e.id}/ticket-types/${s.tts[2].id}/waitlist`, undefined, { token: w.token })).status).toBe(201);
    const G = await order(s, [[0, 1]]);                       // fully refunded earlier
    expect((await api("POST", `/api/orgs/${s.o.id}/orders/${G.order.id}/refunds`, { ticket_ids: [G.tickets[0].id] }, { token: s.u.token, headers: { "idempotency-key": key() } })).status).toBe(201);
    const imp = await up("POST", `${s.base}/attendees/import`, s.u.token, `email,name,ticket_type\ncomp${Date.now()}@example.com,Comp,T0\n`);
    expect(imp.status, imp.text).toBe(200); expect(imp.body.imported).toBe(1);
    expect((await up("PUT", `${s.base}/cover`, s.u.token, png())).status).toBe(200);
    const ledBefore = n(`select count(*) from ledger_entries where org_id='${s.o.id}'`);
    const gBefore = (await api("GET", `/api/orgs/${s.o.id}/ledger`, undefined, { token: s.u.token })).body.summary;
    const refBefore = n(`select count(*) from refunds where order_id in (select id from orders where event_id='${s.e.id}')`);

    const r = await s.cancel(); expect(r.status, r.text).toBe(200);
    invariants(s.e.id);
    const st = (id: string) => sql(`select status from orders where id='${id}'`);
    expect(st(A.order.id)).toBe("refunded"); expect(st(B.order.id)).toBe("refunded"); expect(st(C.order.id)).toBe("refunded");
    expect(st(D.order.id)).toBe("cancelled"); expect(st(E.order.id)).toBe("refunded"); expect(st(G.order.id)).toBe("refunded");
    // one event_cancelled refund per paid order with remaining tickets: A, B, E (not C free, not G already all void)
    const ec = (id: string) => n(`select count(*) from refunds where order_id='${id}' and reason='event_cancelled'`);
    expect([ec(A.order.id), ec(B.order.id), ec(E.order.id), ec(C.order.id), ec(G.order.id), ec(D.order.id)]).toEqual([1, 1, 1, 0, 0, 0]);
    const amt = (id: string) => n(`select amount_cents from refunds where order_id='${id}' and reason='event_cancelled'`);
    expect(amt(A.order.id)).toBe(1400); expect(amt(B.order.id)).toBe(1700); expect(amt(E.order.id)).toBe(300);
    // refund_tickets under the event_cancelled refund = voided tickets
    expect(n(`select count(*) from refund_tickets rt join refunds r on r.id=rt.refund_id where r.order_id='${A.order.id}' and r.reason='event_cancelled'`)).toBe(2);
    expect(n(`select count(*) from refund_tickets rt join refunds r on r.id=rt.refund_id where r.order_id='${B.order.id}' and r.reason='event_cancelled'`)).toBe(3);
    expect(n(`select count(*) from refund_tickets rt join refunds r on r.id=rt.refund_id where r.order_id='${C.order.id}'`)).toBe(0);
    expect(n(`select count(*) from refunds where order_id in (select id from orders where event_id='${s.e.id}')`)).toBe(refBefore + 3);
    // ledger: 3 refund entries, amount = refund amount, linked
    expect(n(`select count(*) from ledger_entries where org_id='${s.o.id}'`)).toBe(ledBefore + 3);
    expect(n(`select count(*) from ledger_entries l join refunds r on r.id=l.refund_id where l.org_id='${s.o.id}' and r.reason='event_cancelled' and l.type='refund' and l.amount_cents=r.amount_cents and l.order_id=r.order_id`)).toBe(3);
    expect(n(`select count(*) from ledger_entries where order_id in ('${C.order.id}','${D.order.id}') and type='refund'`)).toBe(0);
    const g = (await api("GET", `/api/orgs/${s.o.id}/ledger`, undefined, { token: s.u.token })).body.summary;
    expect(g.gross_cents).toBe(gBefore.gross_cents); expect(g.refunded_cents).toBe(gBefore.refunded_cents + 3400); expect(g.net_cents).toBe(g.gross_cents - g.refunded_cents);
    ledgerOk(s.o.id);
    // outbox
    const rows = sql(`select type||'|'||payload from webhook_events where org_id='${s.o.id}' order by created_at, id`).split("\n");
    const types = rows.map((x) => x.split("|")[0]);
    const evTypes = types.filter((t) => t.startsWith("order.refunded") || t === "event.cancelled");
    expect(types[types.length - 1]).toBe("event.cancelled");
    expect(types.filter((t) => t === "event.cancelled").length).toBe(1);
    const refundedRows = sql(`select payload from webhook_events where org_id='${s.o.id}' and type='order.refunded' order by created_at`).split("\n");
    // 2 from manual refunds (A,G) + 3 from the cascade
    expect(refundedRows.length).toBe(5); void evTypes;
    const casc = refundedRows.map((p) => JSON.parse(p)).filter((p) => p.data.refund && [A.order.id, B.order.id, E.order.id].includes(p.data.order.id) && p.data.order.status === "refunded");
    expect(casc.length).toBe(3);
    for (const p of casc) { expect(p.data.order.status).toBe("refunded"); expect(p.data.refund.ticket_ids.length).toBeGreaterThan(0); }
    expect(refundedRows.join("\n")).not.toMatch(/"code"/);
    for (const o of [C.order.id, D.order.id]) expect(refundedRows.join("\n")).not.toContain(o);
    const evp = JSON.parse(sql(`select payload from webhook_events where org_id='${s.o.id}' and type='event.cancelled'`));
    expect(evp.data.event.status).toBe("cancelled"); expect(JSON.stringify(evp)).not.toMatch(/"code"/);
    // jobs: one per order.refunded/event.cancelled for webhook
    void hook;
    // reads
    const att = await api("GET", `${s.base}/attendees`, undefined, { token: s.u.token });
    expect(att.status).toBe(200);
    expect(JSON.stringify(att.body)).not.toMatch(/"status":"(valid|checked_in)"/);
    const ord = await api("GET", `/api/orders/${B.order.id}`, undefined, { token: s.u.token });
    expect(ord.body.tickets.every((t: any) => t.status === "void")).toBe(true);
    // waitlist gone
    expectError(await api("GET", `/api/events/${s.e.id}/ticket-types/${s.tts[2].id}/waitlist/me`, undefined, { token: w.token }), 404);
  });

  it("cancelled event: edits 409, public 404, order/waitlist/import/cover/check-in/refund rules", async () => {
    const s = await setup();
    const A = await order(s, [[0, 2]]); await order(s, [[2, 2]]);
    expect((await up("PUT", `${s.base}/cover`, s.u.token, png())).status).toBe(200);
    expect((await api("GET", `/api/events/${s.e.id}/cover`)).status).toBe(200);
    expect((await s.cancel()).status).toBe(200);
    const T = (m: string, p: string, b?: any, tok = s.u.token) => api(m, p, b, { token: tok });
    for (const tok of [s.u.token, s.staff.token]) {
      expectError(await T("PATCH", s.base, { title: "x" }, tok), 409, "event_cancelled");
      expectError(await T("POST", `${s.base}/publish`, undefined, tok), 409, "event_cancelled");
      expectError(await T("POST", `${s.base}/ticket-types`, { name: "N", price_cents: 1, quantity: 1 }, tok), 409, "event_cancelled");
      expectError(await T("PATCH", `${s.base}/ticket-types/${s.tts[0].id}`, { price_cents: 5 }, tok), 409, "event_cancelled");
      expectError(await up("POST", `${s.base}/attendees/import`, tok, `email,name,ticket_type\na${Date.now()}@example.com,x,T0\n`) as any, 409, "event_cancelled");
    }
    // quantity_below_sold vs event_cancelled on cancelled event: contract says 409 either way; sold_qty is 0 now
    const q = await T("PATCH", `${s.base}/ticket-types/${s.tts[0].id}`, { quantity: 1 });
    expect(q.status).toBe(409);
    expect(sql(`select price_cents from ticket_types where id='${s.tts[0].id}'`)).toBe("700");
    // owner/staff GETs still work
    expect((await T("GET", s.base)).status).toBe(200);
    expect((await T("GET", s.base, undefined, s.staff.token)).status).toBe(200);
    expect((await T("GET", `/api/orgs/${s.o.id}/events`)).status).toBe(200);
    // public
    expectError(await api("GET", `/api/events/${s.e.id}`), 404);
    expectError(await api("GET", `/api/events/${s.e.id}/cover`), 404);
    const pub = await api("GET", `/api/events`); expect(pub.status).toBe(200); expect(pub.text).not.toContain(s.e.id);
    // orders / waitlist / replay
    expectError(await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tts[0].id, quantity: 1 }] }, { token: s.u.token, headers: { "idempotency-key": key() } }), 404);
    expectError(await api("POST", `/api/events/${s.e.id}/ticket-types/${s.tts[2].id}/waitlist`, undefined, { token: (await user()).token }), 404);
    // cover upload on cancelled event: contract lists no 409; must not 5xx; must not be publicly visible
    const cv = await up("PUT", `${s.base}/cover`, s.u.token, png()); expect(cv.status).toBeLessThan(500);
    expectError(await api("GET", `/api/events/${s.e.id}/cover`), 404);
    // check-in on void ticket
    expectError(await api("POST", `${s.base}/check-in`, { code: A.tickets[0].code }, { token: s.staff.token }), 409, "ticket_void");
    // refund on refunded order and pay on cancelled order
    expectError(await api("POST", `/api/orgs/${s.o.id}/orders/${A.order.id}/refunds`, { ticket_ids: [A.tickets[0].id] }, { token: s.u.token, headers: { "idempotency-key": key() } }), 409);
    expect(n(`select count(*) from refunds where order_id='${A.order.id}'`)).toBe(1);
    // buyer can still read order
    expect((await api("GET", `/api/orders/${A.order.id}`, undefined, { token: s.u.token })).body.order.status).toBe("refunded");
    // pay of cancelled-from-pending order
  });

  it("pending order cancelled by cascade cannot be paid; no ledger; inventory freed", async () => {
    const s = await setup();
    const D = await order(s, [[0, 5]], s.u, false);
    expect((await s.cancel()).status).toBe(200);
    const p = await api("POST", `/api/orders/${D.order.id}/pay`, { card_number: OK }, { token: s.u.token });
    expect(p.status).toBe(409);
    expect(n(`select count(*) from ledger_entries where order_id='${D.order.id}'`)).toBe(0);
    const c = await api("POST", `/api/orders/${D.order.id}/cancel`, undefined, { token: s.u.token });
    expect(c.status).toBe(409);
    ledgerOk(s.o.id);
  });

  it("sold_qty recomputed with comp imports and quantity_below_sold before cancel", async () => {
    const s = await setup();
    await order(s, [[0, 4]]);
    expectError(await api("PATCH", `${s.base}/ticket-types/${s.tts[0].id}`, { quantity: 3 }, { token: s.u.token }), 409, "quantity_below_sold");
    expect((await api("PATCH", `${s.base}/ticket-types/${s.tts[0].id}`, { quantity: 4 }, { token: s.u.token })).status).toBe(200);
    expect((await s.cancel()).status).toBe(200);
    invariants(s.e.id);
  });

  it("another event of the same org/buyer is untouched", async () => {
    const s = await setup(); const t = await setup();
    // second event in same org
    const e2 = (await api("POST", `/api/orgs/${s.o.id}/events`, EV, { token: s.u.token })).body.event;
    const tt2 = (await api("POST", `/api/orgs/${s.o.id}/events/${e2.id}/ticket-types`, { name: "Z", price_cents: 400, quantity: 10 }, { token: s.u.token })).body.ticket_type;
    await api("POST", `/api/orgs/${s.o.id}/events/${e2.id}/publish`, undefined, { token: s.u.token });
    const o2 = await api("POST", `/api/events/${e2.id}/orders`, { items: [{ ticket_type_id: tt2.id, quantity: 2 }] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    await api("POST", `/api/orders/${o2.body.order.id}/pay`, { card_number: OK }, { token: s.u.token });
    await order(s, [[0, 2]]);
    await order(t, [[0, 1]]);
    expect((await s.cancel()).status).toBe(200);
    expect(n(`select count(*) from tickets where event_id='${e2.id}' and status='valid'`)).toBe(2);
    expect(sql(`select status from orders where id='${o2.body.order.id}'`)).toBe("paid");
    expect(n(`select sold_qty from ticket_types where id='${tt2.id}'`)).toBe(2);
    expect(n(`select count(*) from tickets where event_id='${t.e.id}' and status='valid'`)).toBe(1);
    expect((await api("GET", `/api/events/${e2.id}`)).status).toBe(200);
    ledgerOk(s.o.id);
  });
});

describe("races", () => {
  it("double cancel in parallel: one 200, rest 409; exactly one cascade", async () => {
    const s = await setup();
    await order(s, [[0, 3]]); await order(s, [[0, 1]], s.u, false);
    const rs = await parallel(8, () => s.cancel());
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
    expect(rs.filter((r) => r.status === 409).length).toBe(7);
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(n(`select count(*) from refunds where reason='event_cancelled' and order_id in (select id from orders where event_id='${s.e.id}')`)).toBe(1);
    expect(n(`select count(*) from webhook_events where org_id='${s.o.id}' and type='event.cancelled'`)).toBe(1);
    invariants(s.e.id); ledgerOk(s.o.id);
  });

  it("cancel vs parallel creates, pays, refunds, check-ins, waitlist, import: 0 x 5xx, I1/I4/I21 hold", async () => {
    for (let round = 0; round < 3; round++) {
      const s = await setup([500, 0, 300], [200, 200, 3]);
      const buyers = await Promise.all([user(), user(), user(), user()]);
      const paidOrders: any[] = [];
      for (let i = 0; i < 12; i++) paidOrders.push(await order(s, [[0, 2]], buyers[i % 4]));
      const pend: any[] = [];
      for (let i = 0; i < 12; i++) pend.push(await order(s, [[0, 1]], buyers[i % 4], false));
      const sold = await order(s, [[2, 3]]);
      const wl = await Promise.all([user(), user(), user()]);
      const allTickets = paidOrders.flatMap((o) => o.tickets);
      const res: any[] = [];
      const jobs: Promise<any>[] = [];
      const add = (label: string, p: () => Promise<any>) => jobs.push(new Promise((r) => setTimeout(r, Math.random() * 30)).then(p).then((x) => res.push({ label, status: x.status, text: x.text })));
      for (let i = 0; i < 40; i++) add("create", () => api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tts[i % 2].id, quantity: 1 }] }, { token: buyers[i % 4].token, headers: { "idempotency-key": key() } }));
      pend.forEach((o) => add("pay", () => api("POST", `/api/orders/${o.order.id}/pay`, { card_number: OK }, { token: buyers[0].token })));
      paidOrders.slice(0, 8).forEach((o, i) => add("refund", () => api("POST", `/api/orgs/${s.o.id}/orders/${o.order.id}/refunds`, { ticket_ids: [o.tickets[0].id] }, { token: s.u.token, headers: { "idempotency-key": key() } })));
      allTickets.slice(0, 20).forEach((t) => add("checkin", () => api("POST", `${s.base}/check-in`, { code: t.code }, { token: s.staff.token })));
      wl.forEach((w) => add("wl", () => api("POST", `/api/events/${s.e.id}/ticket-types/${s.tts[2].id}/waitlist`, undefined, { token: w.token })));
      add("import", () => up("POST", `${s.base}/attendees/import`, s.u.token, `email,name,ticket_type\nr${Date.now()}@example.com,x,T0\n`));
      add("cancelorder", () => api("POST", `/api/orders/${pend[0].order.id}/cancel`, undefined, { token: buyers[0].token }));
      add("patch", () => api("PATCH", `${s.base}/ticket-types/${s.tts[0].id}`, { quantity: 150 }, { token: s.u.token }));
      add("cancel", () => s.cancel());
      add("cancel", () => s.cancel());
      void sold;
      await Promise.all(jobs);
      const bad = res.filter((r) => r.status >= 500);
      expect(bad.map((b) => b.label + " " + b.status + " " + b.text.slice(0, 120))).toEqual([]);
      expect(res.filter((r) => r.label === "cancel" && r.status === 200).length).toBe(1);
      expect(res.filter((r) => r.label === "cancel" && r.status === 409).length).toBe(1);
      invariants(s.e.id); ledgerOk(s.o.id);
      expect(n(`select count(*) from tickets t join orders o on o.id=t.order_id where t.event_id='${s.e.id}' and o.status='refunded' and t.status<>'void'`)).toBe(0);
      expect(n(`select count(*) from webhook_events where org_id='${s.o.id}' and type='event.cancelled'`)).toBe(1);
      const last = sql(`select type from webhook_events where org_id='${s.o.id}' order by created_at desc, id limit 1`);
      const ord = sql(`select type||'@'||to_char(created_at,'HH24:MI:SS.US') from webhook_events where org_id='${s.o.id}' order by created_at desc, id limit 4`);
      expect(last, ord).toBe("event.cancelled");
      // no ticket-type oversell ever
      expect(n(`select count(*) from ticket_types where event_id='${s.e.id}' and sold_qty>quantity`)).toBe(0);
      // refund_tickets unique per ticket, ledger refund total = void priced tickets (ledgerOk) and each order refunded at most once per ticket
      expect(n(`select count(*) from (select ticket_id from refund_tickets group by 1 having count(*)>1) x`)).toBe(0);
    }
  }, 120_000);

  it("cancel vs parallel refunds of the same tickets: no double refund", async () => {
    const s = await setup();
    const A = await order(s, [[0, 5]]);
    const rs = await parallel(10, (i) => i === 0 ? s.cancel() : api("POST", `/api/orgs/${s.o.id}/orders/${A.order.id}/refunds`, { ticket_ids: [A.tickets[i % 5].id] }, { token: s.u.token, headers: { "idempotency-key": key() } }));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    expect(n(`select coalesce(sum(amount_cents),0) from refunds where order_id='${A.order.id}'`)).toBe(3500);
    expect(n(`select coalesce(sum(amount_cents),0) from ledger_entries where order_id='${A.order.id}' and type='refund'`)).toBe(3500);
    ledgerOk(s.o.id);
  });

  it("cancel vs concurrent check-in: ticket ends void; checked-in response never leaves valid ticket", async () => {
    const s = await setup();
    const A = await order(s, [[0, 10]]);
    const rs = await parallel(11, (i) => i === 5 ? s.cancel() : api("POST", `${s.base}/check-in`, { code: A.tickets[i > 5 ? i - 1 : i].code }, { token: s.staff.token }));
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    invariants(s.e.id);
    expect(n(`select amount_cents from refunds where order_id='${A.order.id}' and reason='event_cancelled'`)).toBe(7000);
  });
});

describe("large cascade", () => {
  it("500 paid orders cancel quickly, constant counts", async () => {
    const s = await setup([100, 0, 1], [100000, 10, 1]);
    const bs = await Promise.all(Array.from({ length: 10 }, () => user()));
    for (let b = 0; b < 25; b++) await parallel(20, (i) => order(s, [[0, 2]], bs[i % 10]));
    const t0 = Date.now(); const r = await s.cancel(); const ms = Date.now() - t0;
    expect(r.status, r.text).toBe(200); expect(ms).toBeLessThan(5000);
    expect(n(`select count(*) from refunds where reason='event_cancelled' and order_id in (select id from orders where event_id='${s.e.id}')`)).toBe(500);
    expect(n(`select count(*) from webhook_events where org_id='${s.o.id}' and type='order.refunded'`)).toBe(500);
    invariants(s.e.id); ledgerOk(s.o.id);
  }, 120_000);
});
