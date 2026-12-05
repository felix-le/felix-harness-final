import { describe, it, expect, beforeAll } from "vitest";
import { api, uniqueEmail, expectError, expectNoLeak } from "../helpers.ts";

// J18 security: lead refunds + lead-scoped ledger. Tree: P > A, P > B ; events in A, B, P, no team.
const PW = "secret12345", OK = "4242424242424242";
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random()}`;
const reg = async () => { const email = uniqueEmail("lm"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const EV = (team_id?: string) => ({ title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00", ...(team_id ? { team_id } : {}) });
let O: any, org: any, LA: any, LB: any, LP: any, MA: any, ST: any;
const T: Record<string, string> = {}; const ev: Record<string, any> = {};
const R = (o: string, ids: string[], tok: string, k2 = key(), org2?: string) => api("POST", `/api/orgs/${org2 ?? org.id}/orders/${o}/refunds`, { ticket_ids: ids }, { token: tok, headers: { "idempotency-key": k2 } });
const L = (q: string, tok: string) => api("GET", `/api/orgs/${org.id}/ledger${q}`, undefined, { token: tok });
const orderIds = (r: any) => new Set<string>(r.body.items.map((i: any) => i.order_id));

async function mkEvent(team?: string) {
  const e = (await api("POST", `/api/orgs/${org.id}/events`, EV(team), { token: O.token })).body.event;
  const tt = (await api("POST", `/api/orgs/${org.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 1000, quantity: 100 }, { token: O.token })).body.ticket_type;
  await api("POST", `/api/orgs/${org.id}/events/${e.id}/publish`, undefined, { token: O.token });
  const orders: any[] = [];
  for (let i = 0; i < 2; i++) {
    const c = await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 2 }] }, { token: O.token, headers: { "idempotency-key": key() } });
    const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: OK }, { token: O.token });
    expect(p.status, p.text).toBe(200); orders.push({ order: p.body.order, tickets: p.body.tickets });
  }
  return { e, orders };
}
beforeAll(async () => {
  O = await reg(); LA = await reg(); LB = await reg(); LP = await reg(); MA = await reg(); ST = await reg();
  org = (await api("POST", "/api/orgs", { name: "O", slug: slug() }, { token: O.token })).body.org;
  for (const u of [LA, LB, LP, MA, ST]) expect((await api("POST", `/api/orgs/${org.id}/members`, { email: u.email, role: "staff" }, { token: O.token })).status).toBe(201);
  const mk = async (name: string, parent?: string) => (await api("POST", `/api/orgs/${org.id}/teams`, parent ? { name, parent_team_id: parent } : { name }, { token: O.token })).body.team.id as string;
  T.P = await mk("P"); T.A = await mk("A", T.P); T.B = await mk("B", T.P);
  const add = async (t: string, u: any, role: string) => expect((await api("POST", `/api/orgs/${org.id}/teams/${T[t]}/members`, { user_id: u.id, role }, { token: O.token })).status).toBe(201);
  await add("A", LA, "lead"); await add("B", LB, "lead"); await add("P", LP, "lead"); await add("A", MA, "member");
  ev.A = await mkEvent(T.A); ev.B = await mkEvent(T.B); ev.P = await mkEvent(T.P); ev.N = await mkEvent();
}, 120_000);

describe("J18 lead refunds: scope", () => {
  it("lead of A: sibling / ancestor / no-team orders are 404 and untouched; same body as unknown order", async () => {
    const ghost = await R("ord_AAAAAAAAAAAAAAAAAAAAAA", ["tkt_AAAAAAAAAAAAAAAAAAAAAA"], LA.token);
    expect(ghost.status).toBe(404);
    for (const k2 of ["B", "P", "N"]) {
      const o = ev[k2].orders[0];
      const r = await R(o.order.id, o.tickets.map((t: any) => t.id), LA.token);
      // no-team events are visible to team staff (rule 3), so a non-lead gets 403 there; invisible ones are 404
      const want = k2 === "N" ? 403 : 404;
      expect(r.status, k2).toBe(want); if (want === 404) expect(r.body, k2).toEqual(ghost.body); expectNoLeak(r);
      expect((await R(o.order.id, [], LA.token)).status, k2 + " empty").toBe(want);
      const real = await api("GET", `/api/orders/${o.order.id}`, undefined, { token: O.token });
      expect(real.body.order?.status ?? real.body.status, k2).toBe("paid");
    }
  });
  it("lead of A refunds own event; member/staff-no-team... member 403; sibling lead 404", async () => {
    const o = ev.A.orders[0];
    expect((await R(o.order.id, [o.tickets[0].id], MA.token)).status).toBe(403);
    expect((await R(o.order.id, [o.tickets[0].id], ST.token)).status).toBe(403);
    expect((await R(o.order.id, [o.tickets[0].id], LB.token)).status).toBe(404);
    expect((await R(o.order.id, [o.tickets[0].id], LP.token)).status).toBe(201); // ancestor lead covers descendants
    expect((await R(o.order.id, [o.tickets[1].id], LA.token)).status).toBe(201);
  });
  it("tickets of another event in a refund on a led event: 400, nothing refunded", async () => {
    const o = ev.A.orders[1], foreign = ev.B.orders[1].tickets[0].id;
    const r = await R(o.order.id, [o.tickets[0].id, foreign], LA.token); expectError(r, 400);
    const r2 = await R(o.order.id, [foreign], LA.token); expectError(r2, 400);
    const before = await L("", O.token);
    expect(before.body.items.filter((i: any) => i.order_id === ev.B.orders[1].order.id && i.type === "refund").length).toBe(0);
  });
  it("cross-org: lead's token against another org refund route is 404", async () => {
    const o2 = (await api("POST", "/api/orgs", { name: "Y", slug: slug() }, { token: (await reg()).token })).body.org;
    const o = ev.A.orders[1];
    expect((await R(o.order.id, [o.tickets[0].id], LA.token, key(), o2.id)).status).toBe(404);
  });
  it("idempotency key reuse across leads does not replay another lead's refund or leak", async () => {
    const o = ev.B.orders[0]; const kk = key();
    const r1 = await R(o.order.id, [o.tickets[0].id], LB.token, kk); expect(r1.status).toBe(201);
    // LA reuses LB's key on own order, and on LB's order
    const oa = ev.A.orders[1];
    const r2 = await R(oa.order.id, [oa.tickets[0].id], LA.token, kk);
    expect(r2.body?.refund?.id).not.toBe(r1.body.refund.id);
    const r3 = await R(o.order.id, [o.tickets[0].id], LA.token, kk);
    expect(r3.status).toBe(404); expect(JSON.stringify(r3.body)).not.toContain(r1.body.refund.id);
    // same lead replay is stable
    const r4 = await R(o.order.id, [o.tickets[0].id], LB.token, kk);
    expect([200, 201]).toContain(r4.status);
  });
  it("mass assignment / type confusion / injection on refund body", async () => {
    const o = ev.A.orders[1];
    for (const b of [{ ticket_ids: [o.tickets[1].id], amount_cents: 99999, org_id: "x", team_id: T.B, lead: true, role: "owner", __proto__: { admin: 1 } },
      { ticket_ids: "x" }, { ticket_ids: null }, { ticket_ids: ["' OR 1=1 --"] }, { ticket_ids: [{ $ne: 1 }] }, { ticket_ids: ["a\u0000b"] }, { ticket_ids: [-0, 1.5] }]) {
      const r = await api("POST", `/api/orgs/${org.id}/orders/${o.order.id}/refunds`, b, { token: LA.token, headers: { "idempotency-key": key() } });
      expect(r.status, JSON.stringify(b)).toBeLessThan(500); expectNoLeak(r);
      if (b.ticket_ids !== undefined && !Array.isArray((b as any).amount_cents)) { /* amount must be server-computed */ if (r.status === 201) expect(r.body.refund.amount_cents).toBe(1000); }
    }
    for (const id of ["' OR 1=1 --", "a\u0000b", "%00", "../x", "1;DROP TABLE orders"]) {
      const r = await R(encodeURIComponent(id), ["x"], LA.token); expect(r.status, id).toBeLessThan(500); expect([404, 400]).toContain(r.status); expectNoLeak(r);
    }
  });
});

describe("J18 lead ledger: scope", () => {
  it("lead sees only own-event entries; summary equals items-derived totals; org owner sees all", async () => {
    const own = new Set(ev.A.orders.map((x: any) => x.order.id));
    const all = await L("?limit=1000", O.token); expect(all.status).toBe(200);
    const la = await L("?limit=1000", LA.token); expect(la.status, la.text).toBe(200);
    expect(la.body.items.length).toBeGreaterThan(0);
    for (const i of la.body.items) expect(own.has(i.order_id), i.order_id).toBe(true);
    const pay = la.body.items.filter((i: any) => i.type === "payment").reduce((s: number, i: any) => s + i.amount_cents, 0);
    const ref = la.body.items.filter((i: any) => i.type === "refund").reduce((s: number, i: any) => s + i.amount_cents, 0);
    expect(la.body.summary).toMatchObject({ gross_cents: pay, refunded_cents: ref, net_cents: pay - ref });
    expect(all.body.items.length).toBeGreaterThan(la.body.items.length);
    // ancestor lead sees A,B,P events but not no-team
    const lp = await L("?limit=1000", LP.token); const ids = orderIds(lp);
    for (const x of ev.N.orders) expect(ids.has(x.order.id)).toBe(false);
    for (const x of ev.B.orders) expect(ids.has(x.order.id)).toBe(true);
    // small page: summary still lead-only and whole-ledger
    const p = await L("?limit=1", LA.token); expect(p.body.summary).toEqual(la.body.summary);
  });
  it("cursor tampering / foreign cursor / limit abuse leak nothing", async () => {
    const ownerPage = await L("?limit=1", O.token); const cur = ownerPage.body.next_cursor; expect(cur).toBeTruthy();
    const own = new Set(ev.A.orders.map((x: any) => x.order.id));
    // owner's cursor replayed by a lead: only own entries
    const r = await L(`?limit=1000&cursor=${encodeURIComponent(cur)}`, LA.token);
    expect(r.status).toBeLessThan(500); expectNoLeak(r);
    if (r.status === 200) for (const i of r.body.items) expect(own.has(i.order_id)).toBe(true);
    // walk pages as lead, tamper each cursor
    let c: string | null = null; const seen: string[] = [];
    for (let n = 0; n < 50; n++) {
      const pg: any = await L(`?limit=2${c ? "&cursor=" + encodeURIComponent(c) : ""}`, LA.token); expect(pg.status).toBe(200);
      for (const i of pg.body.items) { expect(own.has(i.order_id)).toBe(true); seen.push(i.id); }
      if (!pg.body.next_cursor) break; c = pg.body.next_cursor;
      for (const t of [c + "A", c!.slice(1), Buffer.from(c!, "base64url").toString().replace(/\d/, "0"), "' OR 1=1 --", Buffer.from(JSON.stringify({ id: "x' OR '1'='1" })).toString("base64url"), Buffer.from("0 OR 1=1").toString("base64url")]) {
        const tr = await L(`?cursor=${encodeURIComponent(t)}`, LA.token); expect(tr.status, t).toBeLessThan(500); expectNoLeak(tr);
        if (tr.status === 200) for (const i of tr.body.items) expect(own.has(i.order_id)).toBe(true);
      }
    }
    expect(new Set(seen).size).toBe(seen.length);
    for (const q of ["?limit=0", "?limit=-1", "?limit=1e3", "?limit=99999999999999999999", "?limit=1001", "?limit[]=1", "?limit=1;DROP", "?cursor[]=x", "?type=refund", "?org_id=x", "?team_id=" + T.B, "?event_id=" + ev.B.e.id, "?event_id=" + ev.B.e.id + "'--", "?order_id=" + ev.B.orders[0].order.id, "?from=2000-01-01%27", "?limit=%00"]) {
      const x = await L(q, LA.token); expect(x.status, q).toBeLessThan(500); expectNoLeak(x);
      if (x.status === 200) for (const i of x.body.items) expect(own.has(i.order_id), q).toBe(true);
    }
  });
  it("roles: member / staff 403, stranger 404, anon 401", async () => {
    expectError(await L("", MA.token), 403); expectError(await L("", ST.token), 403);
    expectError(await L("", (await reg()).token), 404);
    expectError(await api("GET", `/api/orgs/${org.id}/ledger`), 401);
  });
});

describe("J18 demoted lead", () => {
  it("lead removed from last team: cached cursor, ledger and refund with old key fail", async () => {
    const x = await reg();
    expect((await api("POST", `/api/orgs/${org.id}/members`, { email: x.email, role: "staff" }, { token: O.token })).status).toBe(201);
    const A = ev.A.orders[1]; // may be partly refunded; use a fresh event
    const fresh = await mkEvent(T.A);
    expect((await api("POST", `/api/orgs/${org.id}/teams/${T.A}/members`, { user_id: x.id, role: "lead" }, { token: O.token })).status).toBe(201);
    const o = fresh.orders[0], kk = key();
    expect((await R(o.order.id, [o.tickets[0].id], x.token, kk)).status).toBe(201);
    const pg = await L("?limit=1", x.token); expect(pg.body.next_cursor).toBeTruthy();
    expect((await api("DELETE", `/api/orgs/${org.id}/teams/${T.A}/members/${x.id}`, undefined, { token: O.token })).status).toBe(204);
    const l1 = await L(`?cursor=${encodeURIComponent(pg.body.next_cursor)}`, x.token); expectError(l1, 403);
    expectError(await L("", x.token), 403);
    const rr = await R(o.order.id, [o.tickets[0].id], x.token, kk); expectError(rr, 403); // replay with same key must not return the stored refund
    expect((await R(o.order.id, [o.tickets[1].id], x.token)).status).toBe(403);
    // demoted to member in same team
    expect((await api("POST", `/api/orgs/${org.id}/teams/${T.A}/members`, { user_id: x.id, role: "member" }, { token: O.token })).status).toBe(201);
    expectError(await L("", x.token), 403); expect((await R(o.order.id, [o.tickets[1].id], x.token)).status).toBe(403);
    // removed from the org
    await api("DELETE", `/api/orgs/${org.id}/members/${x.id}`, undefined, { token: O.token });
    expect([403, 404]).toContain((await L("", x.token)).status);
    expect([403, 404]).toContain((await R(o.order.id, [o.tickets[1].id], x.token, kk)).status);
  });
  it("lead moved off the event's team loses refunds; event moved away from lead's team loses ledger rows", async () => {
    const f = await mkEvent(T.A); const y = f.orders[0];
    const before = await L("?limit=1000", LA.token); expect(orderIds(before).has(y.order.id)).toBe(true);
    const mv = await api("PATCH", `/api/orgs/${org.id}/events/${f.e.id}`, { team_id: T.B }, { token: O.token });
    expect(mv.status, mv.text).toBe(200);
    expect(orderIds(await L("?limit=1000", LA.token)).has(y.order.id)).toBe(false);
    expect((await R(y.order.id, [y.tickets[0].id], LA.token)).status).toBe(404);
    expect((await R(y.order.id, [y.tickets[0].id], LB.token)).status).toBe(201);
  });
  it("health", async () => { expect((await api("GET", "/health")).status).toBe(200); });
});
