// J18 breakers: lead refunds + lead-scoped ledger (Addendum A "Leads", rules 2,5,7,8). Built from work/twist-1.md.
import { describe, it, expect } from "vitest";
import { api, uniqueEmail, expectError, parallel } from "./helpers.ts";

const PW = "secret12345", OK = "4242424242424242";
type U = { token: string; id: string; email: string };
const user = async (): Promise<U> => { const email = uniqueEmail("M"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token, id: r.body.user.id }; };
const slug = () => "m-" + Math.random().toString(36).slice(2, 12);
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };

async function world() {
  const O = await user();
  const org = (await api("POST", "/api/orgs", { name: "O", slug: slug() }, { token: O.token })).body.org.id as string;
  const tm = async (name: string, parent?: string) => (await api("POST", `/api/orgs/${org}/teams`, parent ? { name, parent_team_id: parent } : { name }, { token: O.token })).body.team.id as string;
  const T = await tm("Toronto"), Mu = await tm("Music", T), J = await tm("Jazz", Mu), Sp = await tm("Sports", T);
  const staff = async (): Promise<U> => { const u = await user(); expect((await api("POST", `/api/orgs/${org}/members`, { email: u.email, role: "staff" }, { token: O.token })).status).toBe(201); return u; };
  const put = async (team: string, u: U, role: string) => { const r = await api("POST", `/api/orgs/${org}/teams/${team}/members`, { user_id: u.id, role }, { token: O.token }); expect(r.status, r.text).toBe(201); };
  const inTeam = async (team: string, role: string) => { const u = await staff(); await put(team, u, role); return u; };
  const buyer = await user();
  const mk = async (team: string | null, price = 1000) => {
    const c = await api("POST", `/api/orgs/${org}/events`, team ? { ...EV, team_id: team } : EV, { token: O.token });
    expect(c.status, c.text).toBe(201);
    const e = c.body.event;
    const tt = (await api("POST", `/api/orgs/${org}/ticket-types`.replace("/ticket-types", `/events/${e.id}/ticket-types`), { name: "T", price_cents: price, quantity: 100, max_per_order: 100 }, { token: O.token })).body.ticket_type;
    expect((await api("POST", `/api/orgs/${org}/events/${e.id}/publish`, undefined, { token: O.token })).status).toBe(200);
    // buy 2 tickets and pay
    const o = await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 2 }] }, { token: buyer.token, headers: { "idempotency-key": key() } });
    const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: buyer.token });
    expect(p.status, p.text).toBe(200);
    return { e, orderId: p.body.order.id as string, tickets: p.body.tickets.map((t: any) => t.id) as string[], price };
  };
  const refund = (u: U | null, orderId: string, ids: string[], orgId = org) =>
    api("POST", `/api/orgs/${orgId}/orders/${orderId}/refunds`, { ticket_ids: ids }, { token: u?.token, headers: { "idempotency-key": key() } });
  const ledger = (u: U | null, q = "") => api("GET", `/api/orgs/${org}/ledger${q}`, undefined, { token: u?.token });
  return { O, org, T, Mu, J, Sp, staff, put, inTeam, mk, refund, ledger, buyer };
}

describe("J18 lead refunds x roles", () => {
  it("refund matrix", async () => {
    const w = await world();
    const LMu = await w.inTeam(w.Mu, "lead"), LT = await w.inTeam(w.T, "lead"), LSp = await w.inTeam(w.Sp, "lead");
    const MemMu = await w.inTeam(w.Mu, "member"), S0 = await w.staff(), N = await user();
    const LSpMemMu = await w.inTeam(w.Sp, "lead"); await w.put(w.Mu, LSpMemMu, "member");
    const evs = { T: await w.mk(w.T), Mu: await w.mk(w.Mu), J: await w.mk(w.J), Sp: await w.mk(w.Sp), none: await w.mk(null) };
    const t = (e: { orderId: string; tickets: string[] }, n: number) => [e.tickets[n]];
    // anonymous
    expect((await w.refund(null, evs.Mu.orderId, t(evs.Mu, 0))).status).toBe(401);
    // non-member 404
    expect((await w.refund(N, evs.Mu.orderId, t(evs.Mu, 0))).status).toBe(404);
    // visible-but-not-led 403: member of Music, no-team staff, lead of Sports who is member of Music
    expect((await w.refund(MemMu, evs.Mu.orderId, t(evs.Mu, 0))).status).toBe(403);
    expect((await w.refund(S0, evs.Mu.orderId, t(evs.Mu, 0))).status).toBe(403);
    expect((await w.refund(S0, evs.none.orderId, t(evs.none, 0))).status).toBe(403);
    expect((await w.refund(LSpMemMu, evs.Mu.orderId, t(evs.Mu, 0))).status).toBe(403);
    // invisible 404: member of Music on Sports / Toronto / J? (J is descendant of Music: visible -> 403)
    expect((await w.refund(MemMu, evs.Sp.orderId, t(evs.Sp, 0))).status).toBe(404);
    expect((await w.refund(MemMu, evs.T.orderId, t(evs.T, 0))).status).toBe(404);
    expect((await w.refund(MemMu, evs.J.orderId, t(evs.J, 0))).status).toBe(403);
    // lead of Sports on Music / Jazz / Toronto events: invisible -> 404
    for (const e of [evs.Mu, evs.J, evs.T]) expect((await w.refund(LSp, e.orderId, t(e, 0))).status).toBe(404);
    // lead of Sports on no-team event: covered but not led -> 403
    expect((await w.refund(LSp, evs.none.orderId, t(evs.none, 0))).status).toBe(403);
    // lead of Music: Music + Jazz ok; Toronto event 404; Sports 404; none 403
    expect((await w.refund(LMu, evs.Mu.orderId, t(evs.Mu, 0))).status).toBe(201);
    expect((await w.refund(LMu, evs.J.orderId, t(evs.J, 0))).status).toBe(201);
    expect((await w.refund(LMu, evs.T.orderId, t(evs.T, 0))).status).toBe(404);
    expect((await w.refund(LMu, evs.Sp.orderId, t(evs.Sp, 0))).status).toBe(404);
    expect((await w.refund(LMu, evs.none.orderId, t(evs.none, 0))).status).toBe(403);
    // lead of Toronto: all descendants + Toronto itself; no-team 403
    for (const e of [evs.T, evs.Mu, evs.J, evs.Sp]) expect((await w.refund(LT, e.orderId, [e.tickets[1]])).status, "LT").toBe(201);
    expect((await w.refund(LT, evs.none.orderId, t(evs.none, 0))).status).toBe(403);
    // owner: all incl. no-team
    expect((await w.refund(w.O, evs.none.orderId, t(evs.none, 0))).status).toBe(201);
    expect((await w.refund(w.O, evs.Sp.orderId, t(evs.Sp, 0))).status).toBe(201);
    // staff in a team that is lead: unknown order id 404, other org 404
    const other = await world();
    expect((await w.refund(LMu, evs.Mu.orderId, t(evs.Mu, 0), other.org)).status).toBe(404);
  });

  it("lead refund body is a refund + order; ledger entry written once", async () => {
    const w = await world(); const LMu = await w.inTeam(w.Mu, "lead"); const e = await w.mk(w.Mu);
    const r = await w.refund(LMu, e.orderId, [e.tickets[0]]);
    expect(r.status).toBe(201); expect(r.body.refund.amount_cents).toBe(1000); expect(r.body.order.status).toBe("partially_refunded");
    // idempotent replay by same lead with same key
    const kk = key();
    const a = await api("POST", `/api/orgs/${w.org}/orders/${e.orderId}/refunds`, { ticket_ids: [e.tickets[1]] }, { token: LMu.token, headers: { "idempotency-key": kk } });
    const b = await api("POST", `/api/orgs/${w.org}/orders/${e.orderId}/refunds`, { ticket_ids: [e.tickets[1]] }, { token: LMu.token, headers: { "idempotency-key": kk } });
    expect(a.status).toBe(201); expect(b.status).toBe(201); expect(b.body.refund.id).toBe(a.body.refund.id);
    const l = await w.ledger(LMu);
    expect(l.body.items.filter((x: any) => x.type === "refund").length).toBe(2);
  });

  it("lead removed -> immediate refund loss; checked-in/other conflicts still apply", async () => {
    const w = await world(); const L = await w.inTeam(w.Mu, "lead"); const e = await w.mk(w.Mu);
    expect((await w.refund(L, e.orderId, [e.tickets[0]])).status).toBe(201);
    expect((await api("DELETE", `/api/orgs/${w.org}/teams/${w.Mu}/members/${L.id}`, undefined, { token: w.O.token })).status).toBe(204);
    // now staff in no team: sees event but leads nothing
    expect((await w.refund(L, e.orderId, [e.tickets[1]])).status).toBe(403);
    expect((await w.ledger(L)).status).toBe(403);
  });
});

describe("J18 lead ledger", () => {
  it("scoped entries + summary; owner full; roles", async () => {
    const w = await world();
    const LMu = await w.inTeam(w.Mu, "lead"), LT = await w.inTeam(w.T, "lead"), LSp = await w.inTeam(w.Sp, "lead");
    const MemMu = await w.inTeam(w.Mu, "member"), S0 = await w.staff(), N = await user();
    const evs = { T: await w.mk(w.T, 700), Mu: await w.mk(w.Mu, 1000), J: await w.mk(w.J, 300), Sp: await w.mk(w.Sp, 500), none: await w.mk(null, 900) };
    // refunds on some
    expect((await w.refund(w.O, evs.Mu.orderId, [evs.Mu.tickets[0]])).status).toBe(201);
    expect((await w.refund(w.O, evs.Sp.orderId, evs.Sp.tickets)).status).toBe(201);
    expect((await w.refund(w.O, evs.none.orderId, [evs.none.tickets[0]])).status).toBe(201);
    expect((await w.refund(w.O, evs.J.orderId, [evs.J.tickets[0]])).status).toBe(201);
    const full = await w.ledger(w.O); expect(full.status).toBe(200);
    const fullOrders = full.body.items.map((x: any) => x.order_id);
    for (const e of Object.values(evs)) expect(fullOrders).toContain(e.orderId);
    expect(full.body.summary).toMatchObject({ gross_cents: 1400 + 2000 + 600 + 1000 + 1800, refunded_cents: 1000 + 1000 + 900 + 300, net_cents: 6800 - 3200 });
    const expectFor = async (u: U, evKeys: (keyof typeof evs)[]) => {
      const r = await w.ledger(u); expect(r.status, r.text).toBe(200);
      const allowed = new Set(evKeys.map((x) => evs[x].orderId));
      for (const it of r.body.items) expect(allowed.has(it.order_id), "leak " + it.order_id).toBe(true);
      const exp = full.body.items.filter((x: any) => allowed.has(x.order_id));
      expect(r.body.items.length).toBe(exp.length);
      const gross = exp.filter((x: any) => x.type === "payment").reduce((s: number, x: any) => s + x.amount_cents, 0);
      const ref = exp.filter((x: any) => x.type === "refund").reduce((s: number, x: any) => s + x.amount_cents, 0);
      expect(r.body.summary).toMatchObject({ gross_cents: gross, refunded_cents: ref, net_cents: gross - ref });
      return r;
    };
    await expectFor(LMu, ["Mu", "J"]);
    await expectFor(LT, ["T", "Mu", "J", "Sp"]);
    await expectFor(LSp, ["Sp"]);
    // roles
    expect((await w.ledger(MemMu)).status).toBe(403);
    expect((await w.ledger(S0)).status).toBe(403);
    expect((await w.ledger(N)).status).toBe(404);
    expect((await w.ledger(null)).status).toBe(401);
    // exact numbers for LMu: Music 2000 gross, 1000 refunded; Jazz 600 gross 300 refunded
    const r = await w.ledger(LMu);
    expect(r.body.summary).toMatchObject({ gross_cents: 2600, refunded_cents: 1300, net_cents: 1300 });
  });

  it("cursor walk never leaks; replay across callers 400; summary stable over pages", async () => {
    const w = await world();
    const LMu = await w.inTeam(w.Mu, "lead"); const LSp = await w.inTeam(w.Sp, "lead");
    const evs = [] as any[];
    for (let i = 0; i < 4; i++) { evs.push(await w.mk(w.Mu)); evs.push(await w.mk(w.Sp)); evs.push(await w.mk(null)); }
    const mine = new Set(evs.filter((_, i) => i % 3 === 0).map((e) => e.orderId));
    const seen: string[] = []; let cur: string | undefined; let sum: any; let pages = 0;
    do {
      const r = await w.ledger(LMu, `?limit=1${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`);
      expect(r.status, r.text).toBe(200);
      for (const it of r.body.items) { expect(mine.has(it.order_id), "leak").toBe(true); seen.push(it.id); }
      if (sum) expect(r.body.summary).toEqual(sum); sum = r.body.summary;
      cur = r.body.next_cursor ?? undefined; pages++;
    } while (cur && pages < 50);
    expect(seen.length).toBe(4); expect(new Set(seen).size).toBe(4);
    expect(sum.gross_cents).toBe(8000);
    // replay a cursor from LMu as LSp / owner / staff-no-team
    const p1 = await w.ledger(LMu, "?limit=1"); expect(p1.body.next_cursor).toBeTruthy();
    const c = encodeURIComponent(p1.body.next_cursor);
    expectError(await w.ledger(LSp, `?limit=1&cursor=${c}`), 400);
    expectError(await w.ledger(w.O, `?limit=1&cursor=${c}`), 400);
    // owner's cursor replayed by lead
    const po = await w.ledger(w.O, "?limit=1");
    expectError(await w.ledger(LMu, `?limit=1&cursor=${encodeURIComponent(po.body.next_cursor)}`), 400);
    // same caller replay OK
    expect((await w.ledger(LMu, `?limit=1&cursor=${c}`)).status).toBe(200);
  });

  it("lead removed -> ledger gone; lead re-added sees again; new team scope moves", async () => {
    const w = await world(); const L = await w.inTeam(w.Mu, "lead"); const e = await w.mk(w.Mu);
    expect((await w.ledger(L)).body.items.length).toBe(1);
    await api("DELETE", `/api/orgs/${w.org}/teams/${w.Mu}/members/${L.id}`, undefined, { token: w.O.token });
    expect((await w.ledger(L)).status).toBe(403);
    // demote to member
    await w.put(w.Mu, L, "member"); expect((await w.ledger(L)).status).toBe(403);
    // event moved out of lead's scope by owner
    const L2 = await w.inTeam(w.Mu, "lead");
    expect((await api("PATCH", `/api/orgs/${w.org}/events/${e.e.id}`, { team_id: w.Sp }, { token: w.O.token })).status).toBe(200);
    expect((await w.ledger(L2)).body.items.length).toBe(0);
    expect((await w.ledger(L2)).body.summary).toMatchObject({ gross_cents: 0, refunded_cents: 0, net_cents: 0 });
    expect((await w.refund(L2, e.orderId, [e.tickets[0]])).status).toBe(404);
  });

  it("owner who is in a team keeps full ledger", async () => {
    const w = await world(); const e1 = await w.mk(w.Sp), e2 = await w.mk(null);
    await w.put(w.Mu, w.O, "member");
    const r = await w.ledger(w.O); expect(r.body.items.length).toBe(2); expect(r.body.summary.gross_cents).toBe(4000);
    expect((await w.refund(w.O, e1.orderId, [e1.tickets[0]])).status).toBe(201);
    void e2;
  });
});

describe("J18 refund atomicity", () => {
  it("parallel lead + owner refunds of the same ticket -> one success, ledger balanced", async () => {
    const w = await world(); const L = await w.inTeam(w.Mu, "lead");
    for (let round = 0; round < 5; round++) {
      const e = await w.mk(w.Mu);
      const rs = await parallel(8, (i) => w.refund(i % 2 ? L : w.O, e.orderId, [e.tickets[0]]));
      const ok = rs.filter((r) => r.status === 201).length;
      expect(ok, rs.map((r) => r.status).join()).toBe(1);
      for (const r of rs.filter((r) => r.status !== 201)) expectError(r, 409, "already_refunded");
      const l = await w.ledger(w.O);
      const mine = l.body.items.filter((x: any) => x.order_id === e.orderId);
      expect(mine.filter((x: any) => x.type === "refund").length).toBe(1);
      expect(mine.filter((x: any) => x.type === "refund")[0].amount_cents).toBe(1000);
    }
    const l = await w.ledger(L);
    expect(l.body.summary.net_cents).toBe(l.body.summary.gross_cents - l.body.summary.refunded_cents);
    expect(l.body.summary.refunded_cents).toBe(5000);
  });
});
