// J20 breakers: cross-feature races for Addendum A (teams). Black-box, built from work/twist-1.md.
// Every race: 0 x 5xx (503 included) and only the role-correct statuses; the end state is checked after the dust settles.
import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel } from "./helpers.ts";

const PW = "secret12345", OK = "4242424242424242";
type U = { token: string; id: string; email: string };
const user = async (): Promise<U> => { const email = uniqueEmail("R"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token, id: r.body.user.id }; };
const slug = () => "r-" + Math.random().toString(36).slice(2, 12);
let k = 0; const key = () => `rk-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const no5 = (rs: { status: number; text: string }[], label: string) => expect(rs.filter((r) => r.status >= 500).map((r) => `${r.status} ${r.text.slice(0, 80)}`), label + ": 5xx").toEqual([]);
const only = (rs: { status: number }[], ok: number[], label: string) => expect([...new Set(rs.map((r) => r.status))].filter((s) => !ok.includes(s)), label + ": unexpected statuses").toEqual([]);

async function world() {
  const O = await user();
  const org = (await api("POST", "/api/orgs", { name: "O", slug: slug() }, { token: O.token })).body.org.id as string;
  const P = (p: string) => `/api/orgs/${org}${p}`;
  const tm = async (name: string, parent?: string) => { const r = await api("POST", P("/teams"), parent ? { name, parent_team_id: parent } : { name }, { token: O.token }); expect(r.status, r.text).toBe(201); return r.body.team.id as string; };
  const staff = async (): Promise<U> => { const u = await user(); expect((await api("POST", P("/members"), { email: u.email, role: "staff" }, { token: O.token })).status).toBe(201); return u; };
  const put = (team: string, u: U, role: string, tok = O.token) => api("POST", P(`/teams/${team}/members`), { user_id: u.id, role }, { token: tok });
  const putOk = async (team: string, u: U, role: string) => { const r = await put(team, u, role); expect(r.status, r.text).toBe(201); };
  const buyer = await user();
  const mk = async (team: string | null, paid = true) => {
    const c = await api("POST", P("/events"), team ? { ...EV, team_id: team } : EV, { token: O.token });
    expect(c.status, c.text).toBe(201);
    const e = c.body.event;
    const tt = (await api("POST", P(`/events/${e.id}/ticket-types`), { name: "T", price_cents: 1000, quantity: 100, max_per_order: 100 }, { token: O.token })).body.ticket_type;
    expect((await api("POST", P(`/events/${e.id}/publish`), undefined, { token: O.token })).status).toBe(200);
    if (!paid) return { e, tt, orderId: "", tickets: [] as string[] };
    const o = await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 6 }] }, { token: buyer.token, headers: { "idempotency-key": key() } });
    const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: buyer.token });
    expect(p.status, p.text).toBe(200);
    return { e, tt, orderId: p.body.order.id as string, tickets: p.body.tickets.map((t: any) => t.id) as string[] };
  };
  const refund = (u: U, orderId: string, ids: string[]) => api("POST", P(`/orders/${orderId}/refunds`), { ticket_ids: ids }, { token: u.token, headers: { "idempotency-key": key() } });
  return { O, org, P, tm, staff, put, putOk, mk, refund, buyer };
}

describe("J20 races: team features", () => {
  it("R1 membership add vs access on scoped routes: only 200/404, end state exact", async () => {
    const w = await world();
    const A = await w.tm("A"), B = await w.tm("B");
    const evB = await w.mk(B, false);
    for (let round = 0; round < 6; round++) {
      const S = await w.staff();
      const rs = await parallel(24, (i) => i === 0 ? w.put(A, S, "member") : i % 3 === 1 ? api("GET", w.P(`/events/${evB.e.id}`), undefined, { token: S.token }) : i % 3 === 2 ? api("GET", w.P("/events"), undefined, { token: S.token }) : api("POST", w.P(`/events/${evB.e.id}/ticket-types`), { name: "x", price_cents: 1, quantity: 1 }, { token: S.token }));
      no5(rs, "R1"); only(rs, [200, 201, 404], "R1");
      expect((await api("GET", w.P(`/events/${evB.e.id}`), undefined, { token: S.token })).status, "after add: invisible").toBe(404);
      expect((await api("GET", w.P("/events"), undefined, { token: S.token })).body.items?.some?.((e: any) => e.id === evB.e.id) ?? false).toBe(false);
      // remove (owner) vs access: after, rule 3 applies again => 200
      const rm = await parallel(20, (i) => i === 0 ? api("DELETE", w.P(`/teams/${A}/members/${S.id}`), undefined, { token: w.O.token }) : api("GET", w.P(`/events/${evB.e.id}`), undefined, { token: S.token }));
      no5(rm, "R1 remove"); only(rm, [200, 204, 404], "R1 remove");
      expect((await api("GET", w.P(`/events/${evB.e.id}`), undefined, { token: S.token })).status).toBe(200);
    }
  }, 120000);

  it("R2 event move vs refund/check-in/orders/attendees/ticket-types: refund is 201 or 404, never 500", async () => {
    const w = await world();
    const A = await w.tm("A"), B = await w.tm("B");
    const L = await w.staff(); await w.putOk(A, L, "lead");
    const M = await w.staff(); await w.putOk(A, M, "member");
    const tally: Record<number, number> = {};
    for (let round = 0; round < 8; round++) {
      const ev = await w.mk(A);
      const rs = await parallel(30, (i) => {
        if (i === 0) return new Promise<any>((r) => setTimeout(r, round * 3)).then(() => api("PATCH", w.P(`/events/${ev.e.id}`), { team_id: B }, { token: w.O.token }));
        if (i % 5 === 1) return w.refund(L, ev.orderId, [ev.tickets[i % 6]]);
        if (i % 5 === 2) return api("GET", w.P(`/events/${ev.e.id}/attendees`), undefined, { token: M.token });
        if (i % 5 === 3) return api("GET", w.P(`/events/${ev.e.id}/orders`), undefined, { token: M.token });
        if (i % 5 === 4) return api("POST", w.P(`/events/${ev.e.id}/ticket-types`), { name: "z", price_cents: 1, quantity: 1 }, { token: M.token });
        return api("GET", w.P(`/events/${ev.e.id}/ledger`), undefined, { token: L.token });
      });
      no5(rs, "R2");
      rs.forEach((r, i) => { if (i % 5 === 1) tally[r.status] = (tally[r.status] ?? 0) + 1; });
      rs.forEach((r, i) => { if (i % 5 === 1) expect([201, 404, 409], `refund status ${r.status} ${r.text.slice(0, 100)}`).toContain(r.status); if (i === 0) expect(r.status).toBe(200); });
      // after: L (lead of A only) and M cannot see the event; no ghost access
      expect((await api("GET", w.P(`/events/${ev.e.id}`), undefined, { token: M.token })).status).toBe(404);
      expect((await w.refund(L, ev.orderId, [ev.tickets[5]])).status).toBe(404);
      // buyer unaffected: can still read own order
      expect((await api("GET", `/api/orders/${ev.orderId}`, undefined, { token: w.buyer.token })).status).toBe(200);
    }
    console.log("R2 refund status tally", JSON.stringify(tally));
  }, 120000);

  it("R3 buyer order+pay during event move: unaffected (201 / 200)", async () => {
    const w = await world();
    const A = await w.tm("A"), B = await w.tm("B");
    const ev = await w.mk(A, false);
    const buyers = await Promise.all(Array.from({ length: 10 }, user));
    const rs = await parallel(11, async (i) => {
      if (i === 0) return api("PATCH", w.P(`/events/${ev.e.id}`), { team_id: B }, { token: w.O.token });
      const b = buyers[i - 1];
      const o = await api("POST", `/api/events/${ev.e.id}/orders`, { items: [{ ticket_type_id: ev.tt.id, quantity: 1 }] }, { token: b.token, headers: { "idempotency-key": key() } });
      if (o.status !== 201) return o;
      return api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: OK }, { token: b.token });
    });
    no5(rs, "R3"); expect(rs.slice(1).map((r) => r.status)).toEqual(Array(10).fill(200));
  }, 60000);

  it("R4 team delete vs event create / event move: no orphan, 204+404 or 409+201/200", async () => {
    const w = await world();
    const src = await w.tm("src");
    const seen = new Set<string>();
    for (let round = 0; round < 30; round++) {
      const T = await w.tm("T" + round);
      const ev = await w.mk(src, false);
      const [del, cr, mv] = await Promise.all([
        api("DELETE", w.P(`/teams/${T}`), undefined, { token: w.O.token }),
        api("POST", w.P("/events"), { ...EV, team_id: T }, { token: w.O.token }),
        api("PATCH", w.P(`/events/${ev.e.id}`), { team_id: T }, { token: w.O.token }),
      ]);
      no5([del, cr, mv], "R4"); expect([204, 409], `R4 del ${del.status} ${del.text.slice(0, 120)} | create ${cr.status} | move ${mv.status}`).toContain(del.status); only([cr, mv], [200, 201, 404], "R4 create/move");
      seen.add(`${del.status}/${cr.status}/${mv.status}`);
      const teamExists = (await api("GET", w.P("/teams?limit=200"), undefined, { token: w.O.token })).body.items.some((t: any) => t.id === T);
      if (del.status === 204) { expect(cr.status).toBe(404); expect(mv.status).toBe(404); expect(teamExists).toBe(false); }
      else { expect(teamExists).toBe(true); }
      if (del.status === 409) expect([cr.status === 201, mv.status === 200].some(Boolean), "409 requires an event in the team").toBe(true);
      const g = await api("GET", w.P(`/events/${ev.e.id}`), undefined, { token: w.O.token });
      if (g.body.event.team_id) expect(g.body.event.team_id === T ? teamExists : true, "no orphan team_id").toBe(true);
    }
    console.log("R4 outcomes (del/create/move)", [...seen].join(" "));
  }, 120000);

  it("R5 reparent races: cycle -> one 200 one 400; depth overflow never > 5; no 5xx", async () => {
    const w = await world();
    for (let round = 0; round < 8; round++) {
      const a = await w.tm("a"), b = await w.tm("b");
      const [x, y] = await Promise.all([
        api("PATCH", w.P(`/teams/${a}`), { parent_team_id: b }, { token: w.O.token }),
        api("PATCH", w.P(`/teams/${b}`), { parent_team_id: a }, { token: w.O.token }),
      ]);
      no5([x, y], "R5 cycle");
      expect([x.status, y.status].sort(), "exactly one move wins").toEqual([200, 400]);
    }
    // depth: chain c1..c4 (levels 1-4) and two roots r1,r2 each with a child; move both roots under c4 / c2 at once
    for (let round = 0; round < 5; round++) {
      const c1 = await w.tm("c1"), c2 = await w.tm("c2", c1), c3 = await w.tm("c3", c2), c4 = await w.tm("c4", c3);
      const r1 = await w.tm("r1"), r1c = await w.tm("r1c", r1), r2 = await w.tm("r2");
      const rs = await Promise.all([
        api("PATCH", w.P(`/teams/${r1}`), { parent_team_id: c4 }, { token: w.O.token }), // r1 level5, r1c level 6 -> 400 team_too_deep
        api("PATCH", w.P(`/teams/${r2}`), { parent_team_id: c4 }, { token: w.O.token }), // level 5 ok
        api("POST", w.P("/teams"), { name: "new", parent_team_id: c4 }, { token: w.O.token }), // level 5 ok
        api("POST", w.P("/teams"), { name: "deep", parent_team_id: r2 }, { token: w.O.token }), // races with r2 move
      ]);
      no5(rs, "R5 depth"); expect(rs[0].status).toBe(400);
      const all = (await api("GET", w.P("/teams?limit=200"), undefined, { token: w.O.token })).body.items as any[];
      const byId = new Map(all.map((t) => [t.id, t]));
      for (const t of all) { let d = 1, c = t; while (c.parent_team_id) { c = byId.get(c.parent_team_id); d++; expect(d).toBeLessThan(6); } }
    }
  }, 120000);

  it("R6 lead demotion vs ledger/refund/webhook create: 200|201 then definitively 403; no 5xx", async () => {
    const w = await world();
    const A = await w.tm("A");
    for (let round = 0; round < 6; round++) {
      const L = await w.staff(); await w.putOk(A, L, "lead");
      const ev = await w.mk(A);
      const rs = await parallel(24, (i) => {
        if (i === 0) return api("DELETE", w.P(`/teams/${A}/members/${L.id}`), undefined, { token: w.O.token });
        if (i % 3 === 1) return api("GET", w.P("/ledger"), undefined, { token: L.token });
        if (i % 3 === 2) return w.refund(L, ev.orderId, [ev.tickets[i % 6]]);
        return api("POST", w.P("/webhooks"), { url: "https://hooks.nx-zz.invalid/hook", events: ["order.paid"] }, { token: L.token });
      });
      no5(rs, "R6");
      rs.forEach((r, i) => { if (i % 3 === 1) expect([200, 403]).toContain(r.status); if (i % 3 === 2) expect([201, 403, 404, 409]).toContain(r.status); if (i % 3 === 0 && i > 0) expect([201, 400, 403, 422]).toContain(r.status); });
      expect(rs[0].status).toBe(204);
      expect((await api("GET", w.P("/ledger"), undefined, { token: L.token })).status, "demoted: ledger 403").toBe(403);
      expect((await w.refund(L, ev.orderId, [ev.tickets[0]])).status, "demoted: refund 403").toBe(403);
      expect((await api("POST", w.P("/webhooks"), { url: "https://hooks.nx-zz.invalid/hook", events: ["order.paid"] }, { token: L.token })).status, "demoted: webhook 403").toBe(403);
    }
  }, 120000);

  it("R7 org member removal vs team add vs access: end state has no team rows for the removed user", async () => {
    const w = await world();
    const A = await w.tm("A");
    for (let round = 0; round < 8; round++) {
      const S = await w.staff();
      const rs = await parallel(12, (i) => i === 0 ? api("DELETE", w.P(`/members/${S.id}`), undefined, { token: w.O.token }) : i % 2 ? w.put(A, S, "member") : api("GET", w.P("/events"), undefined, { token: S.token }));
      no5(rs, "R7"); only(rs, [200, 201, 204, 404, 409], "R7");
      const ms = (await api("GET", w.P(`/teams/${A}/members?limit=200`), undefined, { token: w.O.token })).body.items as any[];
      expect(ms.some((m) => (m.user?.id ?? m.user) === S.id), "removed user left in team").toBe(false);
    }
  }, 120000);

  it("R9 X74 parallel last-team removals by two leads: user keeps >= 1 team, only 204/403/404, no 5xx", async () => {
    const w = await world();
    for (let round = 0; round < 10; round++) {
      const A = await w.tm("A"), B = await w.tm("B");
      const La = await w.staff(), Lb = await w.staff(), U = await w.staff();
      await w.putOk(A, La, "lead"); await w.putOk(B, Lb, "lead"); await w.putOk(A, U, "member"); await w.putOk(B, U, "member");
      const rs = await Promise.all([
        api("DELETE", w.P(`/teams/${A}/members/${U.id}`), undefined, { token: La.token }),
        api("DELETE", w.P(`/teams/${B}/members/${U.id}`), undefined, { token: Lb.token }),
        api("DELETE", w.P(`/teams/${A}/members/${U.id}`), undefined, { token: La.token }),
        api("DELETE", w.P(`/teams/${B}/members/${U.id}`), undefined, { token: Lb.token }),
      ]);
      no5(rs, "R9"); only(rs, [204, 403, 404], "R9");
      const inA = (await api("GET", w.P(`/teams/${A}/members?limit=200`), undefined, { token: w.O.token })).body.items.some((m: any) => m.user.id === U.id);
      const inB = (await api("GET", w.P(`/teams/${B}/members?limit=200`), undefined, { token: w.O.token })).body.items.some((m: any) => m.user.id === U.id);
      expect(inA || inB, "a lead removed the user's last team").toBe(true);
      expect(rs.filter((r) => r.status === 204).length, "exactly one removal succeeds").toBe(1);
    }
  }, 120000);

  it("R8 mixed storm in one org (teams, members, moves, events): 0 x 5xx, no 503", async () => {
    const w = await world();
    const roots = await Promise.all([1, 2, 3, 4].map((i) => w.tm("r" + i)));
    const leads = await Promise.all(roots.map(async (r) => { const u = await w.staff(); await w.putOk(r, u, "lead"); return u; }));
    const evs = await Promise.all(roots.map((r) => w.mk(r, false)));
    const spare = await Promise.all([0, 1, 2, 3].map(() => w.staff()));
    const rs = await parallel(120, (i) => {
      const a = i % 4, b = (i + 1) % 4;
      switch (i % 8) {
        case 0: return api("POST", w.P("/teams"), { name: "c" + i, parent_team_id: roots[a] }, { token: leads[a].token });
        case 1: return api("PATCH", w.P(`/teams/${roots[a]}`), { parent_team_id: roots[b] }, { token: w.O.token });
        case 2: return w.put(roots[a], spare[a], "member", leads[a].token);
        case 3: return api("DELETE", w.P(`/teams/${roots[a]}/members/${spare[a].id}`), undefined, { token: leads[a].token });
        case 4: return api("PATCH", w.P(`/events/${evs[a].e.id}`), { team_id: roots[b] }, { token: w.O.token });
        case 5: return api("POST", w.P("/events"), { ...EV, team_id: roots[a] }, { token: leads[a].token });
        case 6: return api("PATCH", w.P(`/teams/${roots[a]}`), { name: "n" + i }, { token: w.O.token });
        default: return api("GET", w.P("/events"), undefined, { token: leads[a].token });
      }
    });
    no5(rs, "R8");
    expect(rs.filter((r) => r.status === 503).length, "503 under normal contention").toBe(0);
    expect((await api("GET", "/health")).status).toBe(200);
  }, 120000);
});
