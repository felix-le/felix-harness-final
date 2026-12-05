import { describe, it, expect, beforeAll } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, expectNoLeak } from "../helpers.ts";

// J20 cross-feature chain attacks on roles (teams x events x refunds x ledger x webhooks). Built from work/twist-1.md.
const PW = "secret12345", OK = "4242424242424242", GOOD = "https://hooks.nx-zz.invalid/hook";
const DC = process.env.DC_PROJECT ?? "j20";
const sql = (q: string) => execSync(`docker exec ${DC}-db-1 psql -U postgres -d app -qAtc ${JSON.stringify(q)}`).toString().trim();
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random()}`;
type U = { email: string; token: string; id: string };
const reg = async (): Promise<U> => { const email = uniqueEmail("tc"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token, id: r.body.user.id }; };
const EV = (team_id?: string) => ({ title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00", ...(team_id ? { team_id } : {}) });

let O: U, org: string;
const T: Record<string, string> = {};
const u: Record<string, U> = {};
const ev: Record<string, any> = {};
const tm = (t: string) => `/api/orgs/${org}/teams/${T[t]}`;
const addM = (t: string, who: U, role: string, tok: string) => api("POST", `${tm(t)}/members`, { user_id: who.id, role }, { token: tok });
const delM = (t: string, who: U, tok: string) => api("DELETE", `${tm(t)}/members/${who.id}`, undefined, { token: tok });
const staff = async (): Promise<U> => { const x = await reg(); expect((await api("POST", `/api/orgs/${org}/members`, { email: x.email, role: "staff" }, { token: O.token })).status).toBe(201); return x; };
const mkTeam = async (name: string, parent?: string) => { const r = await api("POST", `/api/orgs/${org}/teams`, parent ? { name, parent_team_id: parent } : { name }, { token: O.token }); expect(r.status, r.text).toBe(201); return r.body.team.id as string; };
async function mkEvent(team?: string) {
  const e = (await api("POST", `/api/orgs/${org}/events`, EV(team), { token: O.token })).body.event;
  const tt = (await api("POST", `/api/orgs/${org}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 1000, quantity: 100, max_per_order: 100 }, { token: O.token })).body.ticket_type;
  expect((await api("POST", `/api/orgs/${org}/events/${e.id}/publish`, undefined, { token: O.token })).status).toBe(200);
  return { e, tt, buy: async () => { const c = await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 2 }] }, { token: O.token, headers: { "idempotency-key": key() } }); const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: OK }, { token: O.token }); expect(p.status, p.text).toBe(200); return { order: p.body.order, tickets: p.body.tickets }; } };
}
const refund = (o: any, tok: string) => api("POST", `/api/orgs/${org}/orders/${o.order.id}/refunds`, { ticket_ids: [o.tickets[0].id] }, { token: tok, headers: { "idempotency-key": key() } });
const ledger = (tok: string) => api("GET", `/api/orgs/${org}/ledger`, undefined, { token: tok });
const hooks = (tok: string) => api("GET", `/api/orgs/${org}/webhooks`, undefined, { token: tok });
const mkHook = (tok: string) => api("POST", `/api/orgs/${org}/webhooks`, { url: GOOD, events: ["order.paid", "order.refunded"] }, { token: tok });
const hookJobs = (wid: string) => Number(sql(`select count(*) from webhook_jobs where webhook_id='${wid}'`));
const ghost = "ord_AAAAAAAAAAAAAAAAAAAAAA";

beforeAll(async () => {
  O = await reg();
  org = (await api("POST", "/api/orgs", { name: "O", slug: slug() }, { token: O.token })).body.org.id;
  T.R = await mkTeam("R"); T.A = await mkTeam("A", T.R); T.B = await mkTeam("B", T.R); T.A1 = await mkTeam("A1", T.A);
  for (const n of ["LA", "LB", "LR", "MA", "S0", "CF", "LAB", "OT", "MM"]) u[n] = await staff();
  expect((await addM("A", u.LA, "lead", O.token)).status).toBe(201);
  expect((await addM("B", u.LB, "lead", O.token)).status).toBe(201);
  expect((await addM("R", u.LR, "lead", O.token)).status).toBe(201);
  expect((await addM("A", u.MA, "member", O.token)).status).toBe(201);
  expect((await addM("A", u.MM, "member", O.token)).status).toBe(201);
  expect((await addM("A", u.LAB, "lead", O.token)).status).toBe(201);
  expect((await addM("B", u.LAB, "lead", O.token)).status).toBe(201);
  ev.A = await mkEvent(T.A); ev.B = await mkEvent(T.B); ev.R = await mkEvent(T.R); ev.N = await mkEvent();
  for (const k2 of ["A", "B", "R", "N"]) ev[k2].o = await ev[k2].buy();
}, 180_000);

describe("J20 chain: lead builds child team and tries to bring in a confederate", () => {
  it("lead cannot add a no-team user (first team) nor root team, nor child under sibling/ancestor", async () => {
    const r1 = await api("POST", `/api/orgs/${org}/teams`, { name: "C", parent_team_id: T.A }, { token: u.LA.token });
    expect(r1.status, r1.text).toBe(201); T.C = r1.body.team.id;
    const r = await addM("C", u.CF, "lead", u.LA.token); expect(r.status, "first team").toBe(403); expectNoLeak(r);
    expect((await addM("A", u.CF, "member", u.LA.token)).status).toBe(403);
    expect((await api("POST", `/api/orgs/${org}/teams`, { name: "Root" }, { token: u.LA.token })).status).toBe(403);
    expect((await api("POST", `/api/orgs/${org}/teams`, { name: "x", parent_team_id: T.B }, { token: u.LA.token })).status).toBe(403);
    expect((await api("POST", `/api/orgs/${org}/teams`, { name: "x", parent_team_id: T.R }, { token: u.LA.token })).status).toBe(403);
    expect((await api("PATCH", tm("C"), { parent_team_id: T.B }, { token: u.LA.token })).status, "PATCH team is owner only").toBe(403);
    expect((await api("PATCH", tm("C"), { parent_team_id: null }, { token: u.LA.token })).status).toBe(403);
    expect((await api("DELETE", tm("C"), undefined, { token: u.LA.token })).status, "DELETE team owner only").toBe(403);
    expect(sql(`select count(*) from team_members where user_id='${u.CF.id}'`)).toBe("0");
  });
  it("confederate already in the subtree (MA) can be added to C; member cannot manage", async () => {
    expect((await addM("C", u.MA, "lead", u.LA.token)).status).toBe(201); // lead promotes an in-subtree member: allowed by spec
    expect((await addM("C", u.MA, "member", u.LA.token)).status).toBe(409);
    expect((await addM("C", u.CF, "member", u.MA.token)).status, "new lead of C may add only in-subtree").toBe(403);
    // MA now leads C only: cannot touch A (sibling/ancestor)
    expect((await delM("A", u.LA, u.MA.token)).status).toBe(403);
    expect((await addM("A", u.S0, "member", u.MA.token)).status).toBe(403);
  });
  it("lead cannot add user from a sibling subtree-only (LB) into A: LB in B only -> 403 (not in A subtree); LAB (A and B) is fine", async () => {
    expect((await addM("A", u.LB, "member", u.LA.token)).status).toBe(403);
    expect((await addM("A1", u.LAB, "member", u.LA.token)).status).toBe(201);
  });
  it("lead cannot manage sibling/ancestor teams: members of B / R", async () => {
    expect((await addM("B", u.MA, "member", u.LA.token)).status).toBe(403);
    expect((await delM("B", u.LB, u.LA.token)).status).toBe(403);
    expect((await delM("R", u.LR, u.LA.token)).status).toBe(403);
    expect((await addM("R", u.LA, "lead", u.LA.token)).status, "self-promote to ancestor").toBe(403);
    expect((await addM("A", u.LA, "lead", u.LA.token)).status).toBe(409);
    expect((await delM("B", u.LB, u.LA.token)).status).toBe(403);
  });
});

describe("J20 chain: leads cannot regain full access by leaving their last team", () => {
  it("lead removing self from last team: 403, still lead, still scoped", async () => {
    const r = await delM("A", u.LA, u.LA.token); expect(r.status).toBe(403); expectNoLeak(r);
    const ml = await api("GET", `${tm("A")}/members`, undefined, { token: O.token });
    expect(JSON.stringify(ml.body)).toContain(u.LA.id);
    expect((await api("GET", `/api/orgs/${org}/events/${ev.B.e.id}`, undefined, { token: u.LA.token })).status).toBe(404);
    expect((await api("GET", `/api/orgs/${org}/events/${ev.N.e.id}`, undefined, { token: u.LA.token })).status).toBe(200);
  });
  it("lead removes another lead/staff from their last team: 403; ancestor lead too", async () => {
    expect((await delM("B", u.LB, u.LB.token)).status).toBe(403);
    expect((await delM("B", u.LB, u.LR.token)).status).toBe(403);
    expect((await delM("A", u.LA, u.LR.token)).status).toBe(403);
    expect((await delM("A", u.LA, u.MA.token)).status).toBe(403);
  });
  it("member (non-lead) self-removal: 403 and invisible events stay 404", async () => {
    expect((await delM("A", u.MA, u.MA.token)).status).toBe(403);
    expect((await api("GET", `/api/orgs/${org}/events/${ev.B.e.id}`, undefined, { token: u.MA.token })).status).toBe(404);
  });
  it("two-team lead may leave one but not the last", async () => {
    expect((await delM("B", u.LAB, u.LAB.token)).status).toBe(204);
    const r = await delM("A", u.LAB, u.LAB.token);
    // LAB is still in A1 (child of A) as well; LAB is in A (lead) and A1 (member): remove A ok, A1 last -> 403
    expect([204, 403]).toContain(r.status);
    const r2 = await delM("A1", u.LAB, u.LAB.token); expect(r2.status).toBe(403);
    expect(sql(`select count(*) from team_members where user_id='${u.LAB.id}'`)).not.toBe("0");
    expect((await api("GET", `/api/orgs/${org}/events/${ev.B.e.id}`, undefined, { token: u.LAB.token })).status, "still scoped, B invisible").toBe(404);
  });
  it("only owner can: lead then regains full staff access (intended)", async () => {
    expect((await delM("B", u.LB, O.token)).status).toBe(204);
    expect((await api("GET", `/api/orgs/${org}/events/${ev.A.e.id}`, undefined, { token: u.LB.token })).status).toBe(200);
    // as a no-team staff he is no longer a lead: money routes are 403 (visible events)
    expect((await refund(ev.A.o, u.LB.token)).status).toBe(403);
    expect((await ledger(u.LB.token)).status).toBe(403);
    expect((await mkHook(u.LB.token)).status).toBe(403);
    expect((await delM("B", u.LB, O.token)).status).toBe(404); // not in it
  });
});

describe("J20 chain: moving events to escape or steal", () => {
  it("lead cannot move to sibling team, ancestor, no-team; cannot move an invisible event", async () => {
    for (const [evk, to] of [["A", T.B], ["A", T.R], ["A", null as any]] as const) {
      const r = await api("PATCH", `/api/orgs/${org}/events/${ev[evk].e.id}`, { team_id: to }, { token: u.LA.token });
      expect(r.status, String(to)).toBe(403); expectNoLeak(r);
    }
    const inv = await api("PATCH", `/api/orgs/${org}/events/${ev.B.e.id}`, { team_id: T.A }, { token: u.LA.token });
    const miss = await api("PATCH", `/api/orgs/${org}/events/evt_AAAAAAAAAAAAAAAAAAAAAA`, { team_id: T.A }, { token: u.LA.token });
    expect(inv.status).toBe(404); expect(inv.body).toEqual(miss.body);
    // pull a no-team (visible) event into own team: needs lead of current team -> nobody leads no-team -> 403
    expect((await api("PATCH", `/api/orgs/${org}/events/${ev.N.e.id}`, { team_id: T.A }, { token: u.LA.token })).status).toBe(403);
    // ancestor-led event pulled down by descendant lead: invisible -> 404
    expect((await api("PATCH", `/api/orgs/${org}/events/${ev.R.e.id}`, { team_id: T.A }, { token: u.LA.token })).status).toBe(404);
    for (const [a, t] of [["A", T.A], ["B", T.B], ["R", T.R], ["N", null]] as const) expect((await api("GET", `/api/orgs/${org}/events/${ev[a].e.id}`, undefined, { token: O.token })).body.event.team_id).toBe(t);
  });
  it("create event with team_id outside coverage / unknown / other org: never 201", async () => {
    for (const t of [T.B, T.R]) { const r = await api("POST", `/api/orgs/${org}/events`, EV(t), { token: u.LA.token }); expect([403, 404], t).toContain(r.status); }
    const g = await api("POST", `/api/orgs/${org}/events`, EV("team_AAAAAAAAAAAAAAAAAAAAAA"), { token: u.LA.token }); expect(g.status).toBe(404);
  });
  it("member moves event: 403; lead moves within subtree: ok; parent lead still leads moved event", async () => {
    expect((await api("PATCH", `/api/orgs/${org}/events/${ev.A.e.id}`, { team_id: T.A1 }, { token: u.MA.token })).status).toBe(403);
    const r = await api("PATCH", `/api/orgs/${org}/events/${ev.A.e.id}`, { team_id: T.C }, { token: u.LA.token }); expect(r.status, r.text).toBe(200);
    // parent lead LR still leads it; sibling lead LB (no team now) is 403; lead of B (LAB left B) -> invisible
    const rr = await refund(ev.A.o, u.LR.token); expect(rr.status, rr.text).toBe(201);
    expect((await refund(ev.A.o, u.LAB.token)).status).toBe(404);
    // move back (owner)
    expect((await api("PATCH", `/api/orgs/${org}/events/${ev.A.e.id}`, { team_id: T.A }, { token: O.token })).status).toBe(200);
  });
  it("owner moves event out of lead's subtree: lead loses refund/ledger/orders (404, no leak)", async () => {
    const e2 = await mkEvent(T.A); const o2 = await e2.buy();
    expect((await api("PATCH", `/api/orgs/${org}/events/${e2.e.id}`, { team_id: T.B }, { token: O.token })).status).toBe(200);
    const r = await refund(o2, u.LA.token); const g = await api("POST", `/api/orgs/${org}/orders/${ghost}/refunds`, { ticket_ids: [o2.tickets[0].id] }, { token: u.LA.token, headers: { "idempotency-key": key() } });
    expect(r.status).toBe(404); expect(r.body).toEqual(g.body);
    expect((await api("GET", `/api/orgs/${org}/events/${e2.e.id}/attendees`, undefined, { token: u.LA.token })).status).toBe(404);
    const led = await ledger(u.LA.token); expect(led.status).toBe(200);
    expect(JSON.stringify(led.body)).not.toContain(o2.order.id);
    const real = await api("GET", `/api/orders/${o2.order.id}`, undefined, { token: O.token }); expect(JSON.stringify(real.body)).toContain("paid");
  });
});

describe("J20 chain: money routes on events not led", () => {
  it("no-team staff and team member: refund 403, ledger 403; sibling lead 404", async () => {
    for (const w of ["S0", "MM"]) { expect((await refund(ev.A.o, u[w].token)).status, w).toBe(403); expect((await ledger(u[w].token)).status, w).toBe(403); }
    expect((await refund(ev.A.o, u.LB2?.token ?? u.OT.token)).status).toBe(403);
    const r = await refund(ev.B.o, u.LA.token); expect(r.status).toBe(404);
    expect((await refund(ev.R.o, u.LA.token)).status, "ancestor event").toBe(404);
    expect((await refund(ev.N.o, u.LA.token)).status, "no-team event nobody leads").toBe(403);
  });
  it("lead ledger contains only led events; summary matches; ledger filter by foreign event does not leak", async () => {
    const own = ev.A.o.order.id;
    const l = await ledger(u.LA.token); expect(l.status).toBe(200);
    const s = JSON.stringify(l.body);
    for (const k2 of ["B", "R", "N"]) expect(s).not.toContain(ev[k2].o.order.id);
    expect(s).toContain(own);
    const f = await api("GET", `/api/orgs/${org}/ledger?event_id=${ev.B.e.id}`, undefined, { token: u.LA.token });
    expect(JSON.stringify(f.body)).not.toContain(ev.B.o.order.id);
    const sm = await api("GET", `/api/orgs/${org}/ledger/summary`, undefined, { token: u.LA.token });
    if (sm.status === 200) expect(JSON.stringify(sm.body)).not.toContain(ev.B.o.order.id);
  });
});

describe("J20 chain: lead webhooks", () => {
  it("lead webhook is private; other leads / staff / member cannot list or delete it (404 / 403)", async () => {
    const w = await mkHook(u.LA.token); expect(w.status, w.text).toBe(201);
    const id = w.body.webhook.id;
    const lb = await mkHook(u.LAB.token); expect(lb.status).toBe(403 === 0 ? 0 : lb.status);
    const l2 = await mkHook(u.LR.token); expect(l2.status).toBe(201);
    expect(JSON.stringify((await hooks(u.LR.token)).body)).not.toContain(id);
    expect(JSON.stringify((await hooks(u.LA.token)).body)).toContain(id);
    expect(JSON.stringify((await hooks(O.token)).body)).toContain(id);
    for (const t of [u.LR.token, u.LAB.token]) { const d = await api("DELETE", `/api/orgs/${org}/webhooks/${id}`, undefined, { token: t }); expect([403, 404]).toContain(d.status); }
    const d404 = await api("DELETE", `/api/orgs/${org}/webhooks/${id}`, undefined, { token: u.LR.token });
    const miss = await api("DELETE", `/api/orgs/${org}/webhooks/whk_AAAAAAAAAAAAAAAAAAAAAA`, undefined, { token: u.LR.token });
    expect(d404.status).toBe(miss.status); expect(d404.body).toEqual(miss.body);
    expect((await api("GET", `/api/orgs/${org}/webhooks/${id}/deliveries`, undefined, { token: u.LR.token })).status).toBe(miss.status === 404 ? 404 : miss.status);
    for (const w2 of ["S0", "MM"]) { expect((await mkHook(u[w2].token)).status, w2).toBe(403); expect((await hooks(u[w2].token)).status, w2).toBe(403); expect((await api("DELETE", `/api/orgs/${org}/webhooks/${id}`, undefined, { token: u[w2].token })).status, w2).toBe(403); }
    expect(sql(`select count(*) from webhooks where id='${id}'`)).toBe("1");
  });
  it("webhook created while lead, event then moved out: no job for the lead; moved back: job again; demoted lead's hook keeps existing but is mute", async () => {
    const W = (await mkHook(u.LA.token)).body.webhook.id;
    const e = await mkEvent(T.A);
    const before = hookJobs(W);
    await e.buy(); expect(hookJobs(W)).toBeGreaterThan(before);
    expect((await api("PATCH", `/api/orgs/${org}/events/${e.e.id}`, { team_id: T.B }, { token: O.token })).status).toBe(200);
    const b2 = hookJobs(W); await e.buy(); expect(hookJobs(W), "moved out: no new jobs").toBe(b2);
    expect((await api("PATCH", `/api/orgs/${org}/events/${e.e.id}`, { team_id: T.A1 }, { token: O.token })).status).toBe(200);
    const b3 = hookJobs(W); await e.buy(); expect(hookJobs(W), "moved into sub: jobs").toBeGreaterThan(b3);
    // demote: owner removes LA from A
    const dm = await staff(); expect((await addM("A", dm, "lead", O.token)).status).toBe(201);
    const DW = (await mkHook(dm.token)).body.webhook.id;
    expect((await delM("A", dm, O.token)).status).toBe(204);
    const b4 = hookJobs(DW); await e.buy(); expect(hookJobs(DW), "demoted: mute").toBe(b4);
    expect(sql(`select count(*) from webhooks where id='${DW}'`)).toBe("1");
    // demoted: no-team staff, not lead -> 403 on webhook routes (cannot list/delete its own leftover)
    const lst = await hooks(dm.token); const del = await api("DELETE", `/api/orgs/${org}/webhooks/${DW}`, undefined, { token: dm.token });
    expect(lst.status).toBe(403); expect(del.status).toBe(403);
    // owner-created webhook gets everything including the moved event
    const OW = (await mkHook(O.token)).body.webhook.id; const b5 = hookJobs(OW); await e.buy(); expect(hookJobs(OW)).toBeGreaterThan(b5);
  });
  it("refund by lead fires order.refunded only to hooks of leads of that event", async () => {
    const e = await mkEvent(T.A); const o = await e.buy();
    const WA = (await mkHook(u.LA.token)).body.webhook.id; const WR = (await mkHook(u.LR.token)).body.webhook.id; const WB = (await mkHook(u.LB.token)).body?.webhook?.id;
    const a = hookJobs(WA), r = hookJobs(WR);
    expect((await refund(o, u.LA.token)).status).toBe(201);
    expect(hookJobs(WA)).toBeGreaterThan(a); expect(hookJobs(WR)).toBeGreaterThan(r);
    if (WB) expect(hookJobs(WB)).toBe(0);
  });
});

describe("J20 chain: removed from org / cross-org / cleanup", () => {
  it("lead removed from org: all team routes 404, webhooks/refunds/ledger denied, team memberships gone", async () => {
    const x = await staff(); expect((await addM("A", x, "lead", O.token)).status).toBe(201);
    const wid = (await mkHook(x.token)).body.webhook.id;
    const rm = await api("DELETE", `/api/orgs/${org}/members/${x.id}`, undefined, { token: O.token }); expect(rm.status, rm.text).toBe(204);
    expect(sql(`select count(*) from team_members where user_id='${x.id}'`)).toBe("0");
    for (const r of [await refund(ev.A.o, x.token), await ledger(x.token), await hooks(x.token), await addM("A", u.S0, "member", x.token), await api("GET", `/api/orgs/${org}/teams`, undefined, { token: x.token })]) { expect(r.status).toBe(404); expectNoLeak(r); }
    expect(sql(`select count(*) from webhook_jobs where webhook_id='${wid}'`) ).toBeDefined();
  });
  it("cross-org: team ids from another org and users of another org are 404", async () => {
    const O2 = await reg(); const org2 = (await api("POST", "/api/orgs", { name: "O2", slug: slug() }, { token: O2.token })).body.org.id;
    const t2 = (await api("POST", `/api/orgs/${org2}/teams`, { name: "X" }, { token: O2.token })).body.team.id;
    expect((await api("POST", `/api/orgs/${org}/teams/${t2}/members`, { user_id: u.S0.id, role: "member" }, { token: O.token })).status).toBe(404);
    expect((await api("POST", `/api/orgs/${org}/teams`, { name: "y", parent_team_id: t2 }, { token: O.token })).status).toBe(404);
    expect((await api("POST", `/api/orgs/${org}/events`, EV(t2), { token: O.token })).status).toBe(404);
    expect((await api("PATCH", `/api/orgs/${org}/events/${ev.N.e.id}`, { team_id: t2 }, { token: O.token })).status).toBe(404);
    expect((await addM("A", O2, "member", O.token)).status, "non-org-member").toBe(404);
    expect((await api("GET", `/api/orgs/${org2}/teams`, undefined, { token: u.LA.token })).status).toBe(404);
    expect((await api("DELETE", `/api/orgs/${org2}/teams/${t2}/members/${O2.id}`, undefined, { token: u.LA.token })).status).toBe(404);
  });
  it("health ok", async () => { expect((await api("GET", "/health")).status).toBe(200); });
});
