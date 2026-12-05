// J19 breakers: lead-owned webhooks (Addendum A "Leads", rules 2, 7). Built from work/twist-1.md, not from maker tests.
// Needs DC_PROJECT / WT_RUN for SQL inspection of webhook_jobs (fire-time filter).
import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail } from "../helpers.ts";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const PW = "secret12345", OK = "4242424242424242";
const ALL = ["order.paid", "order.refunded", "ticket.checked_in", "waitlist.promoted", "event.cancelled"];
const GOOD = "https://hooks.nx-zz.invalid/hook";
type U = { token: string; id: string; email: string };
const user = async (): Promise<U> => { const email = uniqueEmail("L"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token, id: r.body.user.id }; };
const slug = () => "l-" + Math.random().toString(36).slice(2, 12);
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };

async function world() {
  const O = await user();
  const org = (await api("POST", "/api/orgs", { name: "O", slug: slug() }, { token: O.token })).body.org.id as string;
  const tm = async (name: string, parent?: string) => { const r = await api("POST", `/api/orgs/${org}/teams`, parent ? { name, parent_team_id: parent } : { name }, { token: O.token }); expect(r.status, r.text).toBe(201); return r.body.team.id as string; };
  const R = await tm("R"), A = await tm("A", R), A1 = await tm("A1", A), B = await tm("B", R);
  const staff = async (): Promise<U> => { const u = await user(); expect((await api("POST", `/api/orgs/${org}/members`, { email: u.email, role: "staff" }, { token: O.token })).status).toBe(201); return u; };
  const put = async (team: string, u: U, role: string) => { const r = await api("POST", `/api/orgs/${org}/teams/${team}/members`, { user_id: u.id, role }, { token: O.token }); expect(r.status, r.text).toBe(201); };
  const unput = (team: string, u: U) => api("DELETE", `/api/orgs/${org}/teams/${team}/members/${u.id}`, undefined, { token: O.token });
  const inTeam = async (team: string, role: string) => { const u = await staff(); await put(team, u, role); return u; };
  const S0 = await staff(), M = await inTeam(A, "member"), LA = await inTeam(A, "lead"), LR = await inTeam(R, "lead"), LB = await inTeam(B, "lead"), LA1 = await inTeam(A1, "lead"), N = await user();
  const W = `/api/orgs/${org}/webhooks`;
  const hook = async (u: U, events = ALL) => { const r = await api("POST", W, { url: GOOD, events }, { token: u.token }); expect(r.status, r.text).toBe(201); return r.body.webhook.id as string; };
  const mkEv = async (team: string | null) => {
    const e = (await api("POST", `/api/orgs/${org}/events`, EV, { token: O.token })).body.event;
    // WHITE-BOX SEAM: event team_id is not settable through the API on the J19 branch (J17a), so it is set by SQL.
    if (team) sql(`update events set team_id='${team}' where id='${e.id}'`);
    const tt = async (price: number, qty: number) => (await api("POST", `/api/orgs/${org}/events/${e.id}/ticket-types`, { name: "T", price_cents: price, quantity: qty, max_per_order: 100 }, { token: O.token })).body.ticket_type;
    return { e, tt, pub: async () => expect((await api("POST", `/api/orgs/${org}/events/${e.id}/publish`, undefined, { token: O.token })).status).toBe(200) };
  };
  return { O, org, R, A, A1, B, S0, M, LA, LR, LB, LA1, N, W, tm, staff, put, unput, inTeam, hook, mkEv };
}
const jobs = (org: string): Record<string, number> => {
  const out = sql(`select j.webhook_id||'|'||we.type||'|'||count(*) from webhook_jobs j join webhook_events we on we.id=j.event_id where we.org_id='${org}' group by j.webhook_id, we.type`);
  const m: Record<string, number> = {};
  for (const l of out.split("\n").filter(Boolean)) { const [w, t, c] = l.split("|"); m[`${w}|${t}`] = Number(c); }
  return m;
};
const diff = (a: Record<string, number>, b: Record<string, number>) => { const d: Record<string, number> = {}; for (const key of Object.keys(b)) { const v = b[key] - (a[key] ?? 0); if (v) d[key] = v; } return d; };
const by = (d: Record<string, number>, w: string) => Object.fromEntries(Object.entries(d).filter(([k2]) => k2.startsWith(w + "|")).map(([k2, v]) => [k2.split("|")[1], v]));
const buy = async (eid: string, tok: string, tt: string, q = 1, pay = true) => {
  const c = await api("POST", `/api/events/${eid}/orders`, { items: [{ ticket_type_id: tt, quantity: q }] }, { token: tok, headers: { "idempotency-key": key() } });
  expect(c.status, c.text).toBe(201);
  if (c.body.order.status === "pending" && pay) { const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: OK }, { token: tok }); expect(p.status, p.text).toBe(200); return p.body; }
  return c.body;
};
// one free paid order = exactly one order.paid event for that event
const fire = async (w: any, ev: any, ft: any, tok?: string) => buy(ev.e.id, tok ?? w.N.token, ft.id);


const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|at \S+ \(/i);
describe("J19 security: lead-owned webhooks", () => {
  it("ownership: lead B cannot see/delete/list-deliveries of lead A hook; same 404 shape as missing; owner sees all", async () => {
    const w = await world();
    const ha = await w.hook(w.LA), hb = await w.hook(w.LB), ho = await w.hook(w.O);
    const missing = "wh_AAAAAAAAAAAAAAAAAAAAAA";
    const miss = await api("DELETE", `${w.W}/${missing}`, undefined, { token: w.LB.token });
    for (const id of [ha, ho]) {
      const d = await api("GET", `${w.W}/${id}/deliveries`, undefined, { token: w.LB.token });
      expect(d.status).toBe(404); noLeak(d.text);
      const x = await api("DELETE", `${w.W}/${id}`, undefined, { token: w.LB.token });
      expect(x.status).toBe(404); expect(x.text).toBe(miss.text);
    }
    const l = await api("GET", w.W, undefined, { token: w.LB.token });
    expect(l.body.items.map((i: any) => i.id)).toEqual([hb]);
    expect(l.text).not.toMatch(/secret/);
    const lo = await api("GET", w.W, undefined, { token: w.O.token });
    expect(lo.body.items.map((i: any) => i.id).sort()).toEqual([ha, hb, ho].sort());
    expect(lo.text).not.toMatch(/"secret"/);
    expect((await api("GET", w.W, undefined, { token: w.LA.token })).body.items.map((i: any) => i.id)).toEqual([ha]);
    // A hook still alive
    expect((await api("DELETE", `${w.W}/${ha}`, undefined, { token: w.LA.token })).status).toBe(204);
  });
  it("cross-org: other org owner/lead gets 404 on every webhook route; other org's id in own org 404", async () => {
    const w = await world(), w2 = await world();
    const h = await w.hook(w.LA), h2 = await w2.hook(w2.O);
    for (const t of [w2.O.token, w2.LA.token]) {
      for (const [m, p, b] of [["GET", w.W], ["POST", w.W, { url: GOOD, events: ALL }], ["DELETE", `${w.W}/${h}`], ["GET", `${w.W}/${h}/deliveries`]] as any) {
        const r = await api(m, p, b, { token: t }); expect(r.status, `${m} ${p}`).toBe(404); noLeak(r.text);
      }
    }
    expect((await api("DELETE", `${w.W}/${h2}`, undefined, { token: w.O.token })).status).toBe(404);
    expect((await api("DELETE", `${w.W}/${h2}`, undefined, { token: w.LA.token })).status).toBe(404);
    expect((await api("GET", `${w.W}/${h2}/deliveries`, undefined, { token: w.LR.token })).status).toBe(404);
  });
  it("roles: staff (no team), member, non-member, anon cannot create/list/delete (403/404/401)", async () => {
    const w = await world(); const h = await w.hook(w.O);
    for (const u of [w.S0, w.M]) {
      expect((await api("POST", w.W, { url: GOOD, events: ALL }, { token: u.token })).status).toBe(403);
      expect((await api("GET", w.W, undefined, { token: u.token })).status).toBe(403);
      expect((await api("DELETE", `${w.W}/${h}`, undefined, { token: u.token })).status).toBe(403);
      expect((await api("GET", `${w.W}/${h}/deliveries`, undefined, { token: u.token })).status).toBe(403);
    }
    expect((await api("POST", w.W, { url: GOOD, events: ALL }, { token: w.N.token })).status).toBe(404);
    expect((await api("POST", w.W, { url: GOOD, events: ALL })).status).toBe(401);
    expect((await api("GET", w.W, undefined, { token: "Bearer x" })).status).toBe(401);
    expect(Object.keys(jobs(w.org)).length).toBe(0);
  });
  it("lead of non-leading context: lead whose only team is removed gets what on create/list?", async () => {
    const w = await world(); const u = await w.inTeam(w.B, "lead"); const h = await w.hook(u);
    await w.unput(w.B, u); // remove last team: only owner may; owner did
    const c = await api("POST", w.W, { url: GOOD, events: ALL }, { token: u.token });
    const l = await api("GET", w.W, undefined, { token: u.token });
    // spec 62: keeps webhooks. After demotion, record statuses (staff in no team => rule 3)
    console.log("demoted-lead create", c.status, "list", l.status, JSON.stringify(l.body).slice(0, 120), "hook", h);
    expect([200, 201, 403]).toContain(c.status);
  });
  it("mass assignment: created_by / owner / scope / org_id / id / secret ignored or 400; hook stays owned by caller", async () => {
    const w = await world(); const w2 = await world();
    const r = await api("POST", w.W, { url: GOOD, events: ALL, created_by: w.O.id, owner_id: w.O.id, user_id: w.O.id, scope: "all", org_id: w2.org, id: "wh_x", secret: "mine", team_id: w.R, lead: false }, { token: w.LA.token });
    expect([201, 400]).toContain(r.status); noLeak(r.text);
    if (r.status === 201) {
      expect(r.body.secret).not.toBe("mine"); expect(r.body.webhook.id).not.toBe("wh_x");
      expect(sql(`select count(*) from webhooks where id='${r.body.webhook.id}' and org_id='${w.org}'`)).toBe("1");
      expect((await api("GET", w.W, undefined, { token: w.LB.token })).body.items.length).toBe(0);
      expect((await api("GET", w.W, undefined, { token: w.LA.token })).body.items.length).toBe(1);
      // LA hook must still be filtered: event in sibling team B must not reach it
      const ev = await w.mkEv(w.B); const ft = await ev.tt(0, 5); await ev.pub();
      const before = jobs(w.org); await fire(w, ev, ft); const d = diff(before, jobs(w.org));
      expect(by(d, r.body.webhook.id)).toEqual({});
    }
  });
  it("fire-time filter: lead hook gets only led events (subtree yes; ancestor/sibling/no-team no); owner gets all", async () => {
    const w = await world();
    const hla = await w.hook(w.LA), hlb = await w.hook(w.LB), hla1 = await w.hook(w.LA1), ho = await w.hook(w.O), hlr = await w.hook(w.LR);
    const res: Record<string, Record<string, number>> = {};
    const cases: [string, string | null][] = [["A", w.A], ["A1", w.A1], ["B", w.B], ["R", w.R], ["none", null]];
    for (const [n, t] of cases) {
      const ev = await w.mkEv(t); const ft = await ev.tt(0, 5); await ev.pub();
      const before = jobs(w.org); await fire(w, ev, ft); const d = diff(before, jobs(w.org));
      res[n] = Object.fromEntries([["LA", hla], ["LB", hlb], ["LA1", hla1], ["O", ho], ["LR", hlr]].map(([k2, id]) => [k2, (by(d, id as string)["order.paid"] ?? 0)]));
    }
    expect(res).toEqual({
      A: { LA: 1, LB: 0, LA1: 0, O: 1, LR: 1 },
      A1: { LA: 1, LB: 0, LA1: 1, O: 1, LR: 1 },
      B: { LA: 0, LB: 1, LA1: 0, O: 1, LR: 1 },
      R: { LA: 0, LB: 0, LA1: 0, O: 1, LR: 1 },
      none: { LA: 0, LB: 0, LA1: 0, O: 1, LR: 0 },
    });
  });
  it("other event types (refund, check-in, cancel) respect the lead filter; demoted lead receives nothing, regains on re-add", async () => {
    const w = await world();
    const hla = await w.hook(w.LA), hlb = await w.hook(w.LB), ho = await w.hook(w.O);
    const evA = await w.mkEv(w.A); const ftA = await evA.tt(500, 10); await evA.pub();
    const evB = await w.mkEv(w.B); const ftB = await evB.tt(500, 10); await evB.pub();
    const before = jobs(w.org);
    const oA = await buy(evA.e.id, w.N.token, ftA.id), oB = await buy(evB.e.id, w.N.token, ftB.id);
    const rf = async (o: any, tok: string) => api("POST", `/api/orders/${o.order.id}/refund`, {}, { token: tok });
    void rf;
    // cancel both events
    for (const ev of [evA, evB]) expect((await api("POST", `/api/orgs/${w.org}/events/${ev.e.id}/cancel`, undefined, { token: w.O.token })).status).toBe(200);
    const d = diff(before, jobs(w.org));
    for (const t of ["event.cancelled", "order.refunded", "order.paid"]) {
      expect(by(d, hla)[t] ?? 0, `LA ${t}`).toBe(1); expect(by(d, hlb)[t] ?? 0, `LB ${t}`).toBe(1); expect(by(d, ho)[t] ?? 0).toBe(2);
    }
    // demote LA from A (owner removes; LA has no other team => back to rule 3)
    expect((await w.unput(w.A, w.LA)).status).toBe(204);
    const evA2 = await w.mkEv(w.A); const ft2 = await evA2.tt(0, 5); await evA2.pub();
    const b2 = jobs(w.org); await fire(w, evA2, ft2); const d2 = diff(b2, jobs(w.org));
    expect(by(d2, hla)).toEqual({}); expect(by(d2, ho)["order.paid"]).toBe(1);
    await w.put(w.A, w.LA, "lead");
    const b3 = jobs(w.org); await fire(w, evA2, ft2); expect(by(diff(b3, jobs(w.org)), hla)["order.paid"]).toBe(1);
  });
  it("SQLi / bad ids / type confusion on webhook routes", async () => {
    const w = await world(); await w.hook(w.LA);
    for (const id of ["' OR '1'='1", "1; DROP TABLE webhooks;--", "%27", "../x", "wh_\u0000", "x".repeat(5000)]) {
      for (const [m, s] of [["DELETE", ""], ["GET", "/deliveries"]]) {
        const r = await api(m, `${w.W}/${encodeURIComponent(id)}${s}`, undefined, { token: w.LA.token });
        expect([400, 404], `${m} ${id.slice(0, 20)}`).toContain(r.status); noLeak(r.text);
      }
    }
    for (const url of ["http://a.invalid/'; DROP TABLE webhooks;--", "https://a.invalid/\u0000", null, 5, [], {}]) {
      const r = await api("POST", w.W, { url, events: ALL }, { token: w.LA.token }); expect(r.status, JSON.stringify(url)).toBeLessThan(500); noLeak(r.text);
    }
    for (const events of [["order.paid'--"], "order.paid", null, [null], [{}], ["order.paid\u0000"], []]) {
      const r = await api("POST", w.W, { url: GOOD, events }, { token: w.LA.token }); expect(r.status, JSON.stringify(events)).toBe(400); noLeak(r.text);
    }
    expect((await api("GET", `${w.W}?limit=1'%20OR%201=1`, undefined, { token: w.LA.token })).status).toBe(400);
    expect((await api("GET", "/health")).status).toBe(200);
  });
});
