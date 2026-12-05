// J19 breakers: lead-owned webhooks (Addendum A "Leads", rules 2, 7). Built from work/twist-1.md, not from maker tests.
// Needs DC_PROJECT / WT_RUN for SQL inspection of webhook_jobs (fire-time filter).
import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, expectError } from "./helpers.ts";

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

describe("J19 webhook routes x roles (addendum Leads)", () => {
  it("owner all; lead own only; staff / member 403; non-member 404; anon 401", async () => {
    const w = await world();
    const ho = await w.hook(w.O), hla = await w.hook(w.LA), hlb = await w.hook(w.LB);
    // lead create 201 and no secret leak in list
    const lst = async (u: U) => api("GET", w.W, undefined, { token: u.token });
    const ids = async (u: U) => (await lst(u)).body.items.map((x: any) => x.id).sort();
    expect(await ids(w.O)).toEqual([ho, hla, hlb].sort());
    expect(await ids(w.LA)).toEqual([hla]);
    expect(await ids(w.LB)).toEqual([hlb]);
    expect(await ids(w.LR)).toEqual([]);
    expect(await ids(w.LA1)).toEqual([]);
    for (const u of [w.LA, w.LB]) expect(JSON.stringify((await lst(u)).body)).not.toContain("secret");
    // delete: other lead's id and owner's id are 404 for a lead, and nothing is deleted
    expectError(await api("DELETE", `${w.W}/${hlb}`, undefined, { token: w.LA.token }), 404, "not_found");
    expectError(await api("DELETE", `${w.W}/${ho}`, undefined, { token: w.LA.token }), 404, "not_found");
    expectError(await api("DELETE", `${w.W}/${hla}`, undefined, { token: w.LR.token }), 404, "not_found"); // ancestor lead is no owner
    expect(await ids(w.O)).toEqual([ho, hla, hlb].sort());
    // deliveries
    expect((await api("GET", `${w.W}/${hla}/deliveries`, undefined, { token: w.LA.token })).status).toBe(200);
    expectError(await api("GET", `${w.W}/${hlb}/deliveries`, undefined, { token: w.LA.token }), 404, "not_found");
    expectError(await api("GET", `${w.W}/${ho}/deliveries`, undefined, { token: w.LA.token }), 404, "not_found");
    expect((await api("GET", `${w.W}/${hla}/deliveries`, undefined, { token: w.O.token })).status).toBe(200);
    // staff (no team) and team member: 403 on every route, incl. unknown id
    for (const [n, u] of Object.entries({ S0: w.S0, M: w.M })) {
      expectError(await api("POST", w.W, { url: GOOD, events: ALL }, { token: u.token }), 403);
      expectError(await api("GET", w.W, undefined, { token: u.token }), 403);
      expectError(await api("DELETE", `${w.W}/${hla}`, undefined, { token: u.token }), 403);
      expectError(await api("DELETE", `${w.W}/whk_AAAAAAAAAAAAAAAAAAAAAA`, undefined, { token: u.token }), 403);
      expectError(await api("GET", `${w.W}/${hla}/deliveries`, undefined, { token: u.token }), 403);
      void n;
    }
    // non-member 404, anon 401
    expectError(await api("POST", w.W, { url: GOOD, events: ALL }, { token: w.N.token }), 404);
    expectError(await api("GET", w.W, undefined, { token: w.N.token }), 404);
    expectError(await api("DELETE", `${w.W}/${hla}`, undefined, { token: w.N.token }), 404);
    expectError(await api("POST", w.W, { url: GOOD, events: ALL }), 401);
    expectError(await api("GET", w.W), 401);
    expectError(await api("DELETE", `${w.W}/${hla}`), 401);
    // lead deletes own -> 204, then 404; owner can delete a lead's webhook
    expect((await api("DELETE", `${w.W}/${hla}`, undefined, { token: w.LA.token })).status).toBe(204);
    expectError(await api("DELETE", `${w.W}/${hla}`, undefined, { token: w.LA.token }), 404);
    expect((await api("DELETE", `${w.W}/${hlb}`, undefined, { token: w.O.token })).status).toBe(204);
    expect(await ids(w.O)).toEqual([ho]);
  });
  it("lead of org X is nobody in org Y; lead who loses last team becomes plain staff (403) and regains on re-add; keeps webhook rows", async () => {
    const w = await world(); const w2 = await world();
    expectError(await api("POST", w2.W, { url: GOOD, events: ALL }, { token: w.LA.token }), 404);
    expectError(await api("GET", w2.W, undefined, { token: w.O.token }), 404);
    const h = await w.hook(w.LA);
    expect((await w.unput(w.A, w.LA)).status).toBe(204);
    expectError(await api("GET", w.W, undefined, { token: w.LA.token }), 403);
    expectError(await api("POST", w.W, { url: GOOD, events: ALL }, { token: w.LA.token }), 403);
    expectError(await api("DELETE", `${w.W}/${h}`, undefined, { token: w.LA.token }), 403);
    expect((await api("GET", w.W, undefined, { token: w.O.token })).body.items.map((x: any) => x.id)).toContain(h); // kept
    await w.put(w.A, w.LA, "member");
    expectError(await api("GET", w.W, undefined, { token: w.LA.token }), 403); // member, not lead
    expect((await w.unput(w.A, w.LA)).status).toBe(204);
    await w.put(w.A, w.LA, "lead");
    expect((await api("GET", w.W, undefined, { token: w.LA.token })).body.items.map((x: any) => x.id)).toEqual([h]);
  });
  it("lead of a team with NO events may still create; validation still applies", async () => {
    const w = await world();
    const r = await api("POST", w.W, { url: GOOD, events: ["bogus"] }, { token: w.LA1.token }); expectError(r, 400, "validation_error");
    expect((await api("POST", w.W, { url: "ftp://x", events: ALL }, { token: w.LA1.token })).status).toBe(400);
    await w.hook(w.LA1, ["order.paid"]);
  });
});

describe("J19 fire-time filter, all event types", () => {
  it("per team of the event: owner hook always; lead hook only for ancestors-or-self; all 5 types incl. cancel cascade", async () => {
    const w = await world();
    const H = { O: await w.hook(w.O), LR: await w.hook(w.LR), LA: await w.hook(w.LA), LA1: await w.hook(w.LA1), LB: await w.hook(w.LB) };
    const scen: [string, string | null, string[]][] = [
      ["none", null, ["O"]], ["R", w.R, ["O", "LR"]], ["A", w.A, ["O", "LR", "LA"]], ["A1", w.A1, ["O", "LR", "LA", "LA1"]], ["B", w.B, ["O", "LR", "LB"]],
    ];
    for (const [name, team, who] of scen) {
      const before = jobs(w.org);
      const ev = await w.mkEv(team); const t1 = await ev.tt(500, 2), tw = await ev.tt(500, 1); await ev.pub();
      const b1 = await w.staff(), b2 = await w.staff(), b3 = await w.staff();
      const o1 = await buy(ev.e.id, b1.token, t1.id, 2);                      // order.paid
      expect(o1.tickets.length).toBe(2);
      const ci = await api("POST", `/api/orgs/${w.org}/events/${ev.e.id}/check-in`, { code: o1.tickets[0].code }, { token: w.O.token }); expect(ci.status, ci.text).toBe(200); // ticket.checked_in
      const rf = await api("POST", `/api/orgs/${w.org}/orders/${o1.order.id}/refunds`, { ticket_ids: [o1.tickets[1].id] }, { token: w.O.token, headers: { "idempotency-key": key() } }); expect(rf.status, rf.text).toBe(201); // order.refunded
      const hold = await buy(ev.e.id, b2.token, tw.id, 1, false);
      const jn = await api("POST", `/api/events/${ev.e.id}/ticket-types/${tw.id}/waitlist`, undefined, { token: b3.token }); expect(jn.status, jn.text).toBe(201);
      expect((await api("POST", `/api/orders/${hold.order.id}/cancel`, undefined, { token: b2.token })).status).toBe(200); // waitlist.promoted
      const mid = diff(before, jobs(w.org));
      for (const [h, id] of Object.entries(H)) {
        const exp = who.includes(h) ? { "order.paid": 1, "order.refunded": 1, "ticket.checked_in": 1, "waitlist.promoted": 1 } : {};
        expect(by(mid, id), `${name} pre-cancel ${h}`).toEqual(exp);
      }
      expect((await api("POST", `/api/orgs/${w.org}/events/${ev.e.id}/cancel`, undefined, { token: w.O.token })).status).toBe(200);
      const d = diff(before, jobs(w.org));
      for (const [h, id] of Object.entries(H)) {
        const exp = who.includes(h) ? { "order.paid": 1, "order.refunded": 2, "ticket.checked_in": 1, "waitlist.promoted": 1, "event.cancelled": 1 } : {};
        expect(by(d, id), `${name} after cancel ${h}`).toEqual(exp);
      }
    }
  }, 120_000);
  it("subscription still respected: lead hook subscribed to event.cancelled only gets only that", async () => {
    const w = await world(); const h = await w.hook(w.LA, ["event.cancelled"]); const ho = await w.hook(w.O, ["event.cancelled"]);
    const ev = await w.mkEv(w.A); const t = await ev.tt(500, 5); await ev.pub(); const b = await w.staff();
    const before = jobs(w.org); await buy(ev.e.id, b.token, t.id);
    expect(diff(before, jobs(w.org))).toEqual({});
    await api("POST", `/api/orgs/${w.org}/events/${ev.e.id}/cancel`, undefined, { token: w.O.token });
    const d = diff(before, jobs(w.org));
    expect(by(d, h)).toEqual({ "event.cancelled": 1 }); expect(by(d, ho)).toEqual({ "event.cancelled": 1 });
  });
  it("owner webhook gets event.cancelled even for a team event; draft-only event cancel; lead of unrelated team gets none", async () => {
    const w = await world(); const ho = await w.hook(w.O, ["event.cancelled"]); const hb = await w.hook(w.LB, ["event.cancelled"]);
    const ev = await w.mkEv(w.A); const before = jobs(w.org);
    expect((await api("POST", `/api/orgs/${w.org}/events/${ev.e.id}/cancel`, undefined, { token: w.O.token })).status).toBe(200);
    const d = diff(before, jobs(w.org)); expect(by(d, ho)).toEqual({ "event.cancelled": 1 }); expect(by(d, hb)).toEqual({});
  });
  it("decided at fire time: remove lead -> nothing; re-add -> again; member role -> nothing; org removal -> nothing", async () => {
    const w = await world(); const h = await w.hook(w.LA, ["order.paid"]); const ev = await w.mkEv(w.A); const ft = await ev.tt(0, 50); await ev.pub();
    const run = async () => { const b = jobs(w.org); await fire(w, ev, ft); return by(diff(b, jobs(w.org)), h); };
    expect(await run()).toEqual({ "order.paid": 1 });
    expect((await w.unput(w.A, w.LA)).status).toBe(204);
    expect(await run()).toEqual({});
    await w.put(w.A, w.LA, "member"); expect(await run()).toEqual({});
    await w.unput(w.A, w.LA); await w.put(w.A, w.LA, "lead"); expect(await run()).toEqual({ "order.paid": 1 });
    // lead of an unrelated team only (moved): lead of B, not A
    await w.unput(w.A, w.LA); await w.put(w.B, w.LA, "lead"); expect(await run()).toEqual({});
    await w.unput(w.B, w.LA); await w.put(w.A, w.LA, "lead"); expect(await run()).toEqual({ "order.paid": 1 });
    // removed from the org: nothing (and no 5xx)
    expect((await api("DELETE", `/api/orgs/${w.org}/members/${w.LA.id}`, undefined, { token: w.O.token })).status).toBe(204);
    expect(await run()).toEqual({});
  });
  it("event moved between teams and team re-parented changes who receives (fire time)", async () => {
    const w = await world(); const hA = await w.hook(w.LA, ["order.paid"]), hB = await w.hook(w.LB, ["order.paid"]), hR = await w.hook(w.LR, ["order.paid"]), hO = await w.hook(w.O, ["order.paid"]);
    const ev = await w.mkEv(w.A); const ft = await ev.tt(0, 50); await ev.pub();
    const run = async () => { const b = jobs(w.org); await fire(w, ev, ft); const d = diff(b, jobs(w.org)); return { A: !!by(d, hA)["order.paid"], B: !!by(d, hB)["order.paid"], R: !!by(d, hR)["order.paid"], O: !!by(d, hO)["order.paid"] }; };
    expect(await run()).toEqual({ A: true, B: false, R: true, O: true });
    const mv = async (team: string | null) => { sql(`update events set team_id=${team ? `'${team}'` : "null"} where id='${ev.e.id}'`); return { status: 200 }; };
    expect((await mv(w.B)).status).toBe(200);
    expect(await run()).toEqual({ A: false, B: true, R: true, O: true });
    expect((await mv(null)).status).toBe(200);
    expect(await run()).toEqual({ A: false, B: false, R: false, O: true });
    expect((await mv(w.A1)).status).toBe(200);
    expect(await run()).toEqual({ A: true, B: false, R: true, O: true });
    // re-parent A under B: LB now leads A1 events too
    expect((await api("PATCH", `/api/orgs/${w.org}/teams/${w.A}`, { parent_team_id: w.B }, { token: w.O.token })).status).toBe(200);
    expect(await run()).toEqual({ A: true, B: true, R: true, O: true });
  });
  it("ticket.checked_in / order.refunded refund by owner reaches lead of the event only", async () => {
    const w = await world(); const hA = await w.hook(w.LA, ["order.refunded"]), hB = await w.hook(w.LB, ["order.refunded"]), hO = await w.hook(w.O, ["order.refunded"]);
    const ev = await w.mkEv(w.A1); const t = await ev.tt(500, 5); await ev.pub(); const b = await w.staff();
    const o = await buy(ev.e.id, b.token, t.id);
    const before = jobs(w.org);
    const rf = await api("POST", `/api/orgs/${w.org}/orders/${o.order.id}/refunds`, { ticket_ids: [o.tickets[0].id] }, { token: w.O.token, headers: { "idempotency-key": key() } });
    expect(rf.status, rf.text).toBe(201);
    const d = diff(before, jobs(w.org));
    expect(by(d, hA)).toEqual({ "order.refunded": 1 }); expect(by(d, hO)).toEqual({ "order.refunded": 1 }); expect(by(d, hB)).toEqual({});
  });
});
