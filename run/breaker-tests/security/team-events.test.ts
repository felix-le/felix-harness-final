import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|\$argon2|password_hash|at \S+ \(/i);
const reg = async () => { const email = uniqueEmail("te"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string, id: r.body.user?.id as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
let O: any, L: any, LB: any, M: any, S: any, N: any, X: any, org: any, orgX: any;
let tA: any, tA1: any, tB: any, tX: any;
const E = (p = "") => `/api/orgs/${org.id}/events${p}`;
const body = (extra: any = {}) => ({ title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00", ...extra });
const mkEv = async (team_id: string | null | undefined, tok = O.token) => (await api("POST", E(), body(team_id === undefined ? {} : { team_id }), { token: tok })).body.event;
const mkTeam = async (name: string, parent?: string) => (await api("POST", `/api/orgs/${org.id}/teams`, parent ? { name, parent_team_id: parent } : { name }, { token: O.token })).body.team;
const addM = (t: any, u: any, role: string) => api("POST", `/api/orgs/${org.id}/teams/${t.id}/members`, { user_id: u.id, role }, { token: O.token });
let evA: any, evA1: any, evB: any, evNone: any;

beforeAll(async () => {
  [O, L, LB, M, S, N, X] = await Promise.all([reg(), reg(), reg(), reg(), reg(), reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: O.token })).body.org;
  orgX = (await api("POST", "/api/orgs", { name: "X", slug: slug() }, { token: X.token })).body.org;
  for (const u of [L, LB, M, S, N]) expect((await api("POST", `/api/orgs/${org.id}/members`, { email: u.email, role: "staff" }, { token: O.token })).status).toBe(201);
  tA = await mkTeam("A"); tA1 = await mkTeam("A1", tA.id); tB = await mkTeam("B");
  tX = (await api("POST", `/api/orgs/${orgX.id}/teams`, { name: "X" }, { token: X.token })).body.team;
  expect(tX?.id).toBeTruthy();
  expect((await addM(tA, L, "lead")).status).toBe(201);
  expect((await addM(tB, LB, "lead")).status).toBe(201);
  expect((await addM(tA1, M, "member")).status).toBe(201);
  expect((await addM(tA, S, "member")).status).toBe(201);
  evA = await mkEv(tA.id); evA1 = await mkEv(tA1.id); evB = await mkEv(tB.id); evNone = await mkEv(undefined);
  expect(evB?.team_id).toBe(tB.id);
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

const sameShape = (a: any, b: any) => { expect(a.status).toBe(b.status); expect(a.body).toEqual(b.body); };

describe("J17a roles: uncovered events are 404 identical to missing", () => {
  it("every event route: uncovered == nonexistent", async () => {
    const ghost = "evt_AAAAAAAAAAAAAAAAAAAAAA";
    const routes: [string, (id: string) => string, any][] = [
      ["GET", id => E(`/${id}`), undefined], ["PATCH", id => E(`/${id}`), { title: "x" }], ["POST", id => E(`/${id}/publish`), undefined],
      ["GET", id => E(`/${id}/orders`), undefined], ["GET", id => E(`/${id}/attendees`), undefined], ["GET", id => E(`/${id}/attendees.csv`), undefined],
      ["POST", id => E(`/${id}/attendees/import`), {}], ["GET", id => E(`/${id}/ticket-types`), undefined],
      ["POST", id => E(`/${id}/ticket-types`), { name: "GA", price_cents: 1, quantity: 1 }],
      ["PATCH", id => E(`/${id}/ticket-types/tt_AAAAAAAAAAAAAAAAAAAAAA`), { name: "x" }],
      ["POST", id => E(`/${id}/check-in`), { code: "x" }], ["POST", id => E(`/${id}/cover`), undefined], ["GET", id => E(`/${id}/ledger`), undefined],
    ];
    const bad: string[] = [];
    for (const [m, p, b] of routes) {
      const missing = await api(m, p(ghost), b, { token: M.token });
      for (const ev of [evB, evA]) {
        const r = await api(m, p(ev.id), b, { token: M.token });
        if (r.status !== missing.status || JSON.stringify(r.body) !== JSON.stringify(missing.body)) bad.push(`${m} ${p("<ev>").replace(org.id, "<org>")} -> ${r.status} (missing -> ${missing.status})`);
        noLeak(r.text);
      }
    }
    expect(bad, "uncovered event must be indistinguishable from missing").toEqual([]);
  });
  it("uncovered staff cannot write ticket types (create then edit)", async () => {
    const c = await api("POST", E(`/${evB.id}/ticket-types`), { name: "HACK", price_cents: 1, quantity: 1 }, { token: M.token });
    expect(c.status).toBe(404);
    const ok = await api("POST", E(`/${evB.id}/ticket-types`), { name: "GA2", price_cents: 1, quantity: 1 }, { token: O.token });
    expect(ok.status).toBe(201);
    const p = await api("PATCH", E(`/${evB.id}/ticket-types/${ok.body.ticket_type.id}`), { name: "HACK" }, { token: M.token });
    expect(p.status).toBe(404);
  });
  it("covers: member of A1 sees A1 + none; not A, not B", async () => {
    expect((await api("GET", E(`/${evA1.id}`), undefined, { token: M.token })).status).toBe(200);
    expect((await api("GET", E(`/${evNone.id}`), undefined, { token: M.token })).status).toBe(200);
    expect((await api("GET", E(`/${evA.id}`), undefined, { token: M.token })).status).toBe(404);
  });
  it("member of A (parent) sees A1 (descendant); sibling B not", async () => {
    expect((await api("GET", E(`/${evA1.id}`), undefined, { token: S.token })).status).toBe(200);
    expect((await api("GET", E(`/${evB.id}`), undefined, { token: S.token })).status).toBe(404);
  });
  it("staff in no team sees all; owner sees all", async () => {
    for (const ev of [evA, evA1, evB, evNone]) for (const t of [N.token, O.token]) expect((await api("GET", E(`/${ev.id}`), undefined, { token: t })).status).toBe(200);
  });
  it("list: counts, cursors, filters leak nothing", async () => {
    const ids = async (tok: string, q = "") => { const out: string[] = []; let cur: string | null = null; for (let i = 0; i < 20; i++) { const r: any = await api("GET", E(`?limit=1${cur ? "&cursor=" + encodeURIComponent(cur) : ""}${q}`), undefined, { token: tok }); expect(r.status).toBe(200); out.push(...r.body.items.map((x: any) => x.id)); cur = r.body.next_cursor; if (!cur) break; } return out; };
    const m = await ids(M.token);
    expect(m).toContain(evA1.id); expect(m).toContain(evNone.id); expect(m).not.toContain(evA.id); expect(m).not.toContain(evB.id);
    const s = await ids(S.token); expect(s).not.toContain(evB.id); expect(s).toContain(evA.id);
    // cursor from owner reused by M must not reveal anything
    const oc: any = await api("GET", E("?limit=1"), undefined, { token: O.token });
    if (oc.body.next_cursor) { const r = await api("GET", E(`?limit=50&cursor=${encodeURIComponent(oc.body.next_cursor)}`), undefined, { token: M.token }); if (r.status === 200) expect(r.body.items.map((x: any) => x.id)).not.toContain(evB.id); }
    // team_id filter query for uncovered team
    for (const q of [`&team_id=${tB.id}`, `&team=${tB.id}`]) { const r: any = await api("GET", E(`?limit=50${q}`), undefined, { token: M.token }); if (r.status === 200) expect(r.body.items.map((x: any) => x.id)).not.toContain(evB.id); }
    // total counts
    const r: any = await api("GET", E("?limit=50"), undefined, { token: M.token });
    for (const k of ["total", "count", "total_count"]) if (k in r.body) expect(r.body[k]).toBe(r.body.items.length);
  });
  it("public / buyer routes unaffected by teams", async () => {
    // publish by owner then public GET
    await api("POST", E(`/${evB.id}/ticket-types`), { name: "GA", price_cents: 100, quantity: 5 }, { token: O.token });
    expect((await api("POST", E(`/${evB.id}/publish`), undefined, { token: O.token })).status).toBe(200);
    expect((await api("GET", `/api/events/${evB.id}`)).status).toBe(200);
  });
});

describe("J17a create with team_id", () => {
  it("staff in team: cannot create into uncovered team (403 or 404 but never 201), can create no-team and covered", async () => {
    const r = await api("POST", E(), body({ team_id: tB.id }), { token: M.token }); expect([403, 404]).toContain(r.status); noLeak(r.text);
    expect((await api("POST", E(), body({ team_id: tA.id }), { token: M.token })).status).not.toBe(201); // parent of M's team
    expect((await api("POST", E(), body({ team_id: tA1.id }), { token: M.token })).status).toBe(201);
    expect((await api("POST", E(), body({ team_id: null }), { token: M.token })).status).toBe(201);
    expect((await api("POST", E(), body(), { token: M.token })).status).toBe(201);
  });
  it("staff in no team can set any org team", async () => { expect((await api("POST", E(), body({ team_id: tB.id }), { token: N.token })).status).toBe(201); });
  it("cross-org team_id -> 404 on create and patch, for owner too", async () => {
    for (const t of [O.token, N.token, L.token]) {
      expect((await api("POST", E(), body({ team_id: tX.id }), { token: t })).status).toBe(404);
      expect((await api("PATCH", E(`/${evNone.id}`), { team_id: tX.id }, { token: t })).status).toBe(404);
    }
    const ghost = await api("POST", E(), body({ team_id: "team_AAAAAAAAAAAAAAAAAAAAAA" }), { token: O.token });
    const cross = await api("POST", E(), body({ team_id: tX.id }), { token: O.token });
    sameShape(ghost, cross);
  });
});

describe("J17a moving events between teams", () => {
  const patch = (ev: any, tid: any, tok: string) => api("PATCH", E(`/${ev.id}`), { team_id: tid }, { token: tok });
  it("plain member / non-lead staff cannot change team_id (403)", async () => {
    const ev = await mkEv(tA1.id);
    for (const [tok, to] of [[M.token, null], [S.token, tB.id], [S.token, null]] as any) { const r = await patch(ev, to, tok); expect(r.status, JSON.stringify([to])).toBe(403); }
    expect((await api("GET", E(`/${ev.id}`), undefined, { token: O.token })).body.event.team_id).toBe(tA1.id);
  });
  it("lead of current but not new team -> 403; lead of new but not current -> 404/403", async () => {
    const ev = await mkEv(tA.id);
    expect((await patch(ev, tB.id, L.token)).status).toBe(403);
    expect((await patch(ev, tA.id, LB.token)).status).toBe(404); // LB can't see it
    const evb = await mkEv(tB.id);
    expect((await patch(evb, tA.id, L.token)).status).toBe(404); // L cannot see evb
    const g = (await api("GET", E(`/${ev.id}`), undefined, { token: O.token })).body.event; expect(g.team_id).toBe(tA.id);
  });
  it("lead cannot move to null (403), cannot move into a non-led team", async () => {
    const ev = await mkEv(tA1.id);
    expect((await patch(ev, null, L.token)).status).toBe(403);
    expect((await patch(ev, tB.id, L.token)).status).toBe(403);
    expect((await patch(ev, tA1.id, L.token)).status).toBeLessThan(300); // lead moving within led subtree OK
    expect((await patch(ev, tA.id, L.token)).status).toBeLessThan(300);
  });
  it("owner may move to null and anywhere; unleads-but-staff in no team: 403 for moving", async () => {
    const ev = await mkEv(tA.id);
    expect((await patch(ev, null, O.token)).status).toBe(200);
    expect((await patch(ev, tB.id, O.token)).status).toBe(200);
    expect((await patch(ev, tA.id, N.token)).status).toBe(403); // N staff, no team, leads nothing
    expect((await patch(evNone, tA.id, N.token)).status).toBe(403);
  });
  it("after losing coverage by move, member gets 404 (no write-after-move)", async () => {
    const ev = await mkEv(tA1.id);
    expect((await patch(ev, tB.id, O.token)).status).toBe(200);
    expect((await api("GET", E(`/${ev.id}`), undefined, { token: M.token })).status).toBe(404);
    expect((await api("PATCH", E(`/${ev.id}`), { title: "x" }, { token: M.token })).status).toBe(404);
  });
  it("title+team_id combined patch by non-lead leaves title unchanged on 403", async () => {
    const ev = await mkEv(tA1.id);
    const r = await api("PATCH", E(`/${ev.id}`), { title: "HACK", team_id: null }, { token: M.token }); expect(r.status).toBe(403);
    expect((await api("GET", E(`/${ev.id}`), undefined, { token: O.token })).body.event.title).toBe("E");
  });
  it("same team_id no-op by non-lead is not a bypass of anything", async () => {
    const ev = await mkEv(tA1.id); const r = await patch(ev, tA1.id, M.token); expect([200, 403]).toContain(r.status);
  });
});

describe("J17a mass assignment and type confusion on team_id", () => {
  it("bad types -> 400 (never 500, never 201)", async () => {
    for (const v of ["", "not-a-uuid", 5, 0, -0, 1.5, true, false, [], [tA.id], {}, { id: tA.id }, "x".repeat(5000), `${tA.id}\u0000`, "\u0000"]) {
      const c = await api("POST", E(), body({ team_id: v }), { token: O.token }); expect([400, 404], `create ${JSON.stringify(v).slice(0, 40)}`).toContain(c.status); noLeak(c.text);
      const p = await api("PATCH", E(`/${evNone.id}`), { team_id: v }, { token: O.token }); expect([400, 404], `patch ${JSON.stringify(v).slice(0, 40)}`).toContain(p.status); noLeak(p.text);
    }
  });
  it("SQL injection in team_id", async () => {
    for (const v of ["' OR 1=1 --", "'; DROP TABLE teams; --", `${tA.id}' OR '1'='1`, "1; SELECT pg_sleep(5)"]) {
      for (const [m, p, b] of [["POST", E(), body({ team_id: v })], ["PATCH", E(`/${evNone.id}`), { team_id: v }]] as any) { const r = await api(m, p, b, { token: O.token }); expect([400, 404]).toContain(r.status); noLeak(r.text); }
    }
    for (const q of [`?team_id=${encodeURIComponent("' OR 1=1 --")}`, `?team_id[]=x`]) { const r = await api("GET", E(q), undefined, { token: M.token }); expect(r.status).toBeLessThan(500); noLeak(r.text); }
    expect((await api("GET", `/api/orgs/${org.id}/teams`, undefined, { token: O.token })).status).toBe(200);
  });
  it("unexpected fields cannot assign team: teamId, team, org_id, team_ids, __proto__", async () => {
    const ev = await mkEv(tA1.id);
    for (const extra of [{ teamId: tB.id }, { team: tB.id }, { team_ids: [tB.id] }, { org_id: orgX.id }, { "__proto__": { team_id: tB.id } }, { constructor: { prototype: { team_id: tB.id } } }, { team_id: undefined, "team_id ": tB.id }]) {
      const r = await api("PATCH", E(`/${ev.id}`), { title: "ok", ...extra }, { token: M.token });
      expect(r.status).toBeLessThan(500); noLeak(r.text);
      const g = (await api("GET", E(`/${ev.id}`), undefined, { token: O.token })).body.event; expect(g.team_id).toBe(tA1.id); expect(g.org_id ?? org.id).toBe(org.id);
    }
    const raw = await fetch(`${process.env.API_URL ?? "http://localhost:8080"}${E(`/${ev.id}`)}`, { method: "PATCH", headers: { "content-type": "application/json", authorization: `Bearer ${M.token}` }, body: `{"title":"p","__proto__":{"team_id":"${tB.id}"}}` });
    expect(raw.status).toBeLessThan(500);
    expect((await api("GET", E(`/${ev.id}`), undefined, { token: O.token })).body.event.team_id).toBe(tA1.id);
  });
  it("team_id absent on PATCH leaves team unchanged; explicit null clears only for permitted", async () => {
    const ev = await mkEv(tA1.id);
    expect((await api("PATCH", E(`/${ev.id}`), { title: "t" }, { token: M.token })).status).toBe(200);
    expect((await api("GET", E(`/${ev.id}`), undefined, { token: O.token })).body.event.team_id).toBe(tA1.id);
  });
  it("team_id returned on every event object (create, get, patch, list)", async () => {
    const ev = await mkEv(tA.id);
    expect(ev).toHaveProperty("team_id");
    const l: any = await api("GET", E("?limit=50"), undefined, { token: O.token });
    for (const i of l.body.items) expect(i).toHaveProperty("team_id");
    expect((await api("PATCH", E(`/${ev.id}`), { title: "q" }, { token: O.token })).body.event).toHaveProperty("team_id");
  });
});

describe("J17a races", () => {
  it("move event into team while the team is deleted: no orphan reference", async () => {
    for (let i = 0; i < 6; i++) {
      const t = await mkTeam("R" + i); const ev = await mkEv(undefined);
      const [mv, del] = await Promise.all([api("PATCH", E(`/${ev.id}`), { team_id: t.id }, { token: O.token }), api("DELETE", `/api/orgs/${org.id}/teams/${t.id}`, undefined, { token: O.token })]);
      expect(mv.status).toBeLessThan(500); expect(del.status).toBeLessThan(500);
      const g: any = await api("GET", E(`/${ev.id}`), undefined, { token: O.token });
      expect(g.status).toBe(200);
      if (g.body.event.team_id) {
        // event references a team: team must still exist and delete must have been refused
        expect(del.status).toBe(409);
        expect((await api("GET", `/api/orgs/${org.id}/teams`, undefined, { token: O.token })).body.items.map((x: any) => x.id)).toContain(g.body.event.team_id);
      } else expect([204, 404]).toContain(mv.status === 200 ? 999 : mv.status);
    }
  });
  it("create event into team while the team is deleted", async () => {
    for (let i = 0; i < 6; i++) {
      const t = await mkTeam("C" + i);
      const [cr, del] = await Promise.all([api("POST", E(), body({ team_id: t.id }), { token: O.token }), api("DELETE", `/api/orgs/${org.id}/teams/${t.id}`, undefined, { token: O.token })]);
      expect(cr.status).toBeLessThan(500); expect(del.status).toBeLessThan(500);
      if (cr.status === 201) expect(del.status).toBe(409);
    }
  });
  it("removing last team membership concurrently with patch never 500", async () => {
    const t = await mkTeam("RM"); const u = await reg();
    await api("POST", `/api/orgs/${org.id}/members`, { email: u.email, role: "staff" }, { token: O.token });
    await addM(t, u, "lead"); const ev = await mkEv(t.id);
    const rs = await Promise.all([api("PATCH", E(`/${ev.id}`), { team_id: null }, { token: u.token }), api("DELETE", `/api/orgs/${org.id}/teams/${t.id}/members/${u.id}`, undefined, { token: O.token })]);
    for (const r of rs) expect(r.status).toBeLessThan(500);
    // a lead never ends with event unteamed
    const g: any = await api("GET", E(`/${ev.id}`), undefined, { token: O.token });
    expect(rs[0].status === 200 ? "moved" : "kept").toBe(g.body.event.team_id === null ? "moved" : "kept");
    expect(rs[0].status).not.toBe(200); // lead must never null the team
  });
  it("burst create doesn't crash", async () => { const rs = await parallel(20, () => api("POST", E(), body({ team_id: tA.id }), { token: O.token })); for (const r of rs) expect(r.status).toBe(201); });
});

describe("J17a remaining routes by uncovered staff (orders, tickets, checkin, csv, covers, refunds, ledger, webhooks)", () => {
  it("uncovered event sub-routes are 404 for M, and leads of other subtree", async () => {
    const ghost = "evt_AAAAAAAAAAAAAAAAAAAAAA";
    const paths: [string, (id: string) => string, any][] = [
      ["GET", id => E(`/${id}/attendees.csv`), undefined], ["GET", id => E(`/${id}/attendees?limit=5`), undefined],
      ["POST", id => E(`/${id}/check-in`), { code: "x" }], ["POST", id => E(`/${id}/cover`), undefined],
      ["POST", id => E(`/${id}/cancel`), undefined], ["POST", id => E(`/${id}/attendees/import`), { rows: [] }], ["PUT", id => E(`/${id}/cover`), undefined],
    ];
    for (const [m, p, b] of paths) {
      const miss = await api(m, p(ghost), b, { token: M.token });
      const r = await api(m, p(evB.id), b, { token: M.token });
      expect(r.status, `${m} ${p("<B>")}`).toBe(miss.status); expect(r.body).toEqual(miss.body);
      const r2 = await api(m, p(evA.id), b, { token: LB.token });
      expect(r2.status).toBe(miss.status);
    }
  });
  it("lead of A cannot refund/webhook/ledger for B events; ledger filtered", async () => {
    const l = await api("GET", `/api/orgs/${org.id}/ledger?limit=100`, undefined, { token: LB.token }); expect(l.status).toBeLessThan(500);
    const w = await api("GET", `/api/orgs/${org.id}/webhooks`, undefined, { token: M.token }); expect([403, 404]).toContain(w.status);
    const w2 = await api("POST", `/api/orgs/${org.id}/webhooks`, { url: "http://example.com/h", events: ["order.paid"] }, { token: M.token }); expect([400, 403, 404]).toContain(w2.status);
  });
});
