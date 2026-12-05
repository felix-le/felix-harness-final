// J16 teams: role matrix built from Addendum A (work/twist-1.md), not from maker tests.
import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";

const PW = "secret12345";
type U = { token: string; id: string; email: string };
const user = async (): Promise<U> => { const email = uniqueEmail("t"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token, id: r.body.user.id }; };
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);

class Fx {
  org!: string; O!: U;
  async init() { this.O = await user(); this.org = (await api("POST", "/api/orgs", { name: "O", slug: slug() }, { token: this.O.token })).body.org.id; return this; }
  staff = async (role = "staff"): Promise<U> => { const u = await user(); const r = await api("POST", `/api/orgs/${this.org}/members`, { email: u.email, role }, { token: this.O.token }); expect(r.status).toBe(201); return u; };
  team = async (name: string, parent?: string, tok = this.O.token) => { const r = await api("POST", `/api/orgs/${this.org}/teams`, parent ? { name, parent_team_id: parent } : { name }, { token: tok }); expect(r.status, r.text).toBe(201); return r.body.team.id as string; };
  put = async (team: string, u: U, role: "lead" | "member") => { const r = await api("POST", `/api/orgs/${this.org}/teams/${team}/members`, { user_id: u.id, role }, { token: this.O.token }); expect(r.status, r.text).toBe(201); };
  inTeam = async (team: string, role: "lead" | "member" = "member") => { const u = await this.staff(); await this.put(team, u, role); return u; };
  add = (team: string, who: U, uid: string, role: any = "member", org = this.org) => api("POST", `/api/orgs/${org}/teams/${team}/members`, { user_id: uid, role }, { token: who.token });
  rm = (team: string, who: U, uid: string) => api("DELETE", `/api/orgs/${this.org}/teams/${team}/members/${uid}`, undefined, { token: who.token });
}
// Tree: R > A > A1 > A11 ; R > B
async function world() {
  const f = await new Fx().init();
  const R = await f.team("R"), A = await f.team("A", R), A1 = await f.team("A1", A), A11 = await f.team("A11", A1), B = await f.team("B", R);
  const S0 = await f.staff(), M = await f.inTeam(A, "member"), LA = await f.inTeam(A, "lead"), LR = await f.inTeam(R, "lead"),
    LB = await f.inTeam(B, "lead"), LA1 = await f.inTeam(A1, "lead"), N = await user();
  return { f, R, A, A1, A11, B, S0, M, LA, LR, LB, LA1, N };
}
const anon = { token: undefined as any };
const T = (o: string, p = "") => `/api/orgs/${o}/teams${p}`;
const st = (r: { status: number; text: string }) => `${r.status} ${r.text.slice(0, 120)}`;

describe("teams x actors", () => {
  it("GET teams / GET members: every org member 200, non-member 404, anon 401", async () => {
    const w = await world();
    for (const [n, u] of Object.entries({ O: w.f.O, S0: w.S0, M: w.M, LA: w.LA, LR: w.LR, LB: w.LB, LA1: w.LA1 })) {
      for (const p of [T(w.f.org), T(w.f.org, `/${w.A}/members`)]) { const r = await api("GET", p, undefined, { token: u.token }); expect(r.status, `${n} ${p}`).toBe(200); expect(Array.isArray(r.body.items)).toBe(true); }
    }
    const lst = (await api("GET", T(w.f.org), undefined, { token: w.S0.token })).body.items;
    expect(lst.length).toBe(5); for (const t of lst) expect(Object.keys(t)).toEqual(expect.arrayContaining(["id", "name", "parent_team_id"]));
    for (const p of [T(w.f.org), T(w.f.org, `/${w.A}/members`)]) {
      expectError(await api("GET", p, undefined, { token: w.N.token }), 404, "not_found");
      expectError(await api("GET", p), 401);
    }
    expectError(await api("GET", T(w.f.org, `/team_AAAAAAAAAAAAAAAAAAAAAA/members`), undefined, { token: w.S0.token }), 404, "not_found");
  });

  it("POST root: owner 201; staff S0, member, leads of any team 403; N 404; anon 401", async () => {
    const w = await world();
    for (const [n, u] of Object.entries({ S0: w.S0, M: w.M, LA: w.LA, LR: w.LR, LB: w.LB, LA1: w.LA1 })) { const r = await api("POST", T(w.f.org), { name: "x" }, { token: u.token }); expect(r.status, `${n} ${st(r)}`).toBe(403); }
    expectError(await api("POST", T(w.f.org), { name: "x" }, { token: w.N.token }), 404);
    expectError(await api("POST", T(w.f.org), { name: "x" }), 401);
    const r = await api("POST", T(w.f.org), { name: "x" }, { token: w.f.O.token });
    expect(r.status).toBe(201); expect(r.body.team.parent_team_id).toBeNull();
    // owner who is also in a team and an owner-role promoted user
    const o2 = await w.f.staff("owner"); expect((await api("POST", T(w.f.org), { name: "y" }, { token: o2.token })).status).toBe(201);
  });

  it("POST child under A: owner/lead of A/lead of ancestor 201; member, S0, sibling lead, descendant lead 403; N 404", async () => {
    const w = await world();
    const mk = (u: U) => api("POST", T(w.f.org), { name: "c", parent_team_id: w.A }, { token: u.token });
    for (const [n, u] of Object.entries({ O: w.f.O, LA: w.LA, LR: w.LR })) { const r = await mk(u); expect(r.status, `${n} ${st(r)}`).toBe(201); expect(r.body.team.parent_team_id).toBe(w.A); }
    for (const [n, u] of Object.entries({ S0: w.S0, M: w.M, LB: w.LB, LA1: w.LA1 })) { const r = await mk(u); expect(r.status, `${n} ${st(r)}`).toBe(403); }
    expectError(await mk(w.N), 404); expectError(await api("POST", T(w.f.org), { name: "c", parent_team_id: w.A }), 401);
    // lead of A cannot create under B or R
    for (const p of [w.B, w.R]) expect((await api("POST", T(w.f.org), { name: "c", parent_team_id: p }, { token: w.LA.token })).status).toBe(403);
    // M4: unknown parent: manager 404, no-manage-right 403
    const ghost = "team_AAAAAAAAAAAAAAAAAAAAAA";
    expect((await api("POST", T(w.f.org), { name: "c", parent_team_id: ghost }, { token: w.f.O.token })).status).toBe(404);
    expect((await api("POST", T(w.f.org), { name: "c", parent_team_id: ghost }, { token: w.LA.token })).status).toBe(404);
    expect((await api("POST", T(w.f.org), { name: "c", parent_team_id: ghost }, { token: w.S0.token })).status).toBe(403);
    expect((await api("POST", T(w.f.org), { name: "c", parent_team_id: ghost }, { token: w.M.token })).status).toBe(403);
    // other-org parent
    const o2 = await new Fx().init(); const foreign = await o2.team("F");
    expect((await api("POST", T(w.f.org), { name: "c", parent_team_id: foreign }, { token: w.f.O.token })).status).toBe(404);
    expect((await api("POST", T(w.f.org), { name: "c", parent_team_id: foreign }, { token: w.S0.token })).status).toBe(403);
    // validation
    for (const b of [{}, { name: "" }, { name: "n".repeat(201) }, { name: 5 }, { name: "a\u0000b" }, { name: "x", parent_team_id: 5 }]) expect((await api("POST", T(w.f.org), b, { token: w.f.O.token })).status, JSON.stringify(b)).toBe(400);
  });

  it("PATCH team: only owner 200; everybody else 403 (incl. lead of the team and of ancestor); N 404; A 401", async () => {
    const w = await world();
    for (const [n, u] of Object.entries({ S0: w.S0, M: w.M, LA: w.LA, LR: w.LR, LB: w.LB, LA1: w.LA1 })) { const r = await api("PATCH", T(w.f.org, `/${w.A}`), { name: "z" }, { token: u.token }); expect(r.status, `${n} ${st(r)}`).toBe(403); }
    expectError(await api("PATCH", T(w.f.org, `/${w.A}`), { name: "z" }, { token: w.N.token }), 404);
    expectError(await api("PATCH", T(w.f.org, `/${w.A}`), { name: "z" }), 401);
    const r = await api("PATCH", T(w.f.org, `/${w.A}`), { name: "z" }, { token: w.f.O.token }); expect(r.status).toBe(200); expect(r.body.team.name).toBe("z");
    // manage 403 before body 400
    expect((await api("PATCH", T(w.f.org, `/${w.A}`), {}, { token: w.LA.token })).status).toBe(403);
    expect((await api("PATCH", T(w.f.org, `/${w.A}`), {}, { token: w.f.O.token })).status).toBe(400);
    expect((await api("PATCH", T(w.f.org, `/${w.A}`), { name: "" }, { token: w.f.O.token })).status).toBe(400);
    // 404 team before 403
    expect((await api("PATCH", T(w.f.org, `/team_AAAAAAAAAAAAAAAAAAAAAA`), { name: "z" }, { token: w.S0.token })).status).toBe(404);
    // move to root (null) and back
    const m = await api("PATCH", T(w.f.org, `/${w.A1}`), { parent_team_id: null }, { token: w.f.O.token }); expect(m.status).toBe(200); expect(m.body.team.parent_team_id).toBeNull();
    expect((await api("PATCH", T(w.f.org, `/${w.A1}`), { parent_team_id: w.A }, { token: w.f.O.token })).status).toBe(200);
    // other-org team / parent
    const o2 = await new Fx().init(); const foreign = await o2.team("F");
    expect((await api("PATCH", T(w.f.org, `/${foreign}`), { name: "q" }, { token: w.f.O.token })).status).toBe(404);
    expect((await api("PATCH", T(w.f.org, `/${w.A}`), { parent_team_id: foreign }, { token: w.f.O.token })).status).toBe(404);
    expect((await api("PATCH", T(o2.org, `/${w.A}`), { name: "q" }, { token: w.f.O.token })).status).toBe(404); // not a member of org2
  });

  it("DELETE team: only owner 204; others 403; N 404; A 401; children -> 409 team_not_empty; other-org 404", async () => {
    const w = await world();
    for (const [n, u] of Object.entries({ S0: w.S0, M: w.M, LA: w.LA, LR: w.LR, LB: w.LB, LA1: w.LA1 })) { const r = await api("DELETE", T(w.f.org, `/${w.A11}`), undefined, { token: u.token }); expect(r.status, `${n} ${st(r)}`).toBe(403); }
    expectError(await api("DELETE", T(w.f.org, `/${w.A11}`), undefined, { token: w.N.token }), 404);
    expectError(await api("DELETE", T(w.f.org, `/${w.A11}`)), 401);
    expectError(await api("DELETE", T(w.f.org, `/${w.A}`), undefined, { token: w.f.O.token }), 409, "team_not_empty");
    expectError(await api("DELETE", T(w.f.org, `/${w.R}`), undefined, { token: w.f.O.token }), 409, "team_not_empty");
    expect((await api("DELETE", T(w.f.org, `/${w.A11}`), undefined, { token: w.f.O.token })).status).toBe(204);
    expect((await api("GET", T(w.f.org, `/${w.A11}/members`), undefined, { token: w.f.O.token })).status).toBe(404);
    expect((await api("DELETE", T(w.f.org, `/${w.A11}`), undefined, { token: w.f.O.token })).status).toBe(404);
    const o2 = await new Fx().init(); const foreign = await o2.team("F");
    expect((await api("DELETE", T(w.f.org, `/${foreign}`), undefined, { token: w.f.O.token })).status).toBe(404);
  });

  it("team delete removes memberships (observable via first-team rule)", async () => {
    const w = await world();
    const C = await w.f.team("C", w.B); const u = await w.f.staff(); await w.f.put(C, u, "member");
    expect((await w.f.add(w.B, w.LB, u.id)).status).toBe(201); // u in union (C under B) -> ok; u now also in B
    await w.f.rm(w.B, w.f.O, u.id);
    const v = await w.f.staff(); await w.f.put(C, v, "member");
    expect((await api("DELETE", T(w.f.org, `/${C}`), undefined, { token: w.f.O.token })).status).toBe(204);
    expect((await w.f.add(w.B, w.LB, v.id)).status, "v is in no team after C deleted").toBe(403);
    // and user can be added to a fresh team by owner without 409
    const D = await w.f.team("D"); expect((await w.f.add(D, w.f.O, v.id)).status).toBe(201);
  });
});

describe("team members x actors", () => {
  it("add: owner any org member 201 (lead/member); non-org-member 404; bad body 400", async () => {
    const w = await world();
    const a = await w.f.staff(), b = await w.f.staff(), stranger = await user();
    const r1 = await w.f.add(w.A, w.f.O, a.id, "lead"); expect(r1.status).toBe(201); expect(r1.body).toMatchObject({ team_id: w.A, role: "lead" }); expect(r1.body.user.id).toBe(a.id);
    expect((await w.f.add(w.B, w.f.O, b.id, "member")).status).toBe(201);
    expectError(await w.f.add(w.A, w.f.O, stranger.id), 404, "not_found");
    expectError(await w.f.add(w.A, w.f.O, "usr_AAAAAAAAAAAAAAAAAAAAAA"), 404, "not_found");
    const c = await w.f.staff();
    for (const body of [{ role: "member" }, { user_id: c.id }, { user_id: c.id, role: "owner" }, { user_id: c.id, role: "LEAD" }, { user_id: 5, role: "member" }, { user_id: c.id, role: 1 }])
      expect((await api("POST", T(w.f.org, `/${w.A}/members`), body, { token: w.f.O.token })).status, JSON.stringify(body)).toBe(400);
    // owner may also be added to a team (owner in teams = owner in none)
    expect((await w.f.add(w.A, w.f.O, w.f.O.id, "member")).status).toBe(201);
    expect((await api("POST", T(w.f.org), { name: "still root" }, { token: w.f.O.token })).status).toBe(201);
  });

  it("add: non-managers 403 (member, S0, sibling lead, descendant lead), N 404, anon 401 - even for unknown user_id", async () => {
    const w = await world();
    const u = await w.f.inTeam(w.A1);
    for (const [n, who] of Object.entries({ M: w.M, S0: w.S0, LB: w.LB, LA1: w.LA1 })) {
      const r = await w.f.add(w.A, who, u.id); expect(r.status, `${n} ${st(r)}`).toBe(403);
      const g = await w.f.add(w.A, who, "usr_AAAAAAAAAAAAAAAAAAAAAA"); expect(g.status, `${n} unknown user ${st(g)}`).toBe(403);
      const s = await w.f.add(w.A, who, (await user()).id); expect(s.status, `${n} stranger ${st(s)}`).toBe(403);
    }
    expectError(await w.f.add(w.A, w.N, u.id), 404);
    expectError(await w.f.add(w.A, anon as any, u.id), 401);
    // manager + non-org-member user: 404 before first-team 403
    expect((await w.f.add(w.A, w.LA, (await user()).id)).status).toBe(404);
    expect((await w.f.add(w.A, w.LA, "usr_AAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
    // team 404 before 403
    expect((await w.f.add("team_AAAAAAAAAAAAAAAAAAAAAA", w.S0, u.id)).status).toBe(404);
  });

  it("add by lead: union rule D53", async () => {
    const w = await world();
    // lead of A adds user only in A1 (descendant) into A: 201
    const ua1 = await w.f.inTeam(w.A1); expect((await w.f.add(w.A, w.LA, ua1.id)).status).toBe(201);
    // lead of R adds user only in A11 into B: 201 (subtree of R contains both)
    const ua11 = await w.f.inTeam(w.A11); expect((await w.f.add(w.B, w.LR, ua11.id, "lead")).status).toBe(201);
    // lead of ancestor adds into a deep descendant
    const ub = await w.f.inTeam(w.B); expect((await w.f.add(w.A11, w.LR, ub.id)).status).toBe(201);
    // lead of A adds user in no team: 403
    const none = await w.f.staff(); expect((await w.f.add(w.A, w.LA, none.id)).status).toBe(403);
    expect((await w.f.add(w.A1, w.LA, none.id)).status).toBe(403);
    // user only in sibling subtree B: 403 for lead of A
    const onlyB = await w.f.inTeam(w.B); expect((await w.f.add(w.A, w.LA, onlyB.id)).status).toBe(403);
    // lead of descendant adds into ancestor: 403 (manage)
    const ua11b = await w.f.inTeam(w.A11); expect((await w.f.add(w.A, w.LA1, ua11b.id)).status).toBe(403);
    // lead of sibling adds into this team: 403
    expect((await w.f.add(w.A, w.LB, ua11b.id)).status).toBe(403);
    // lead of descendant adds user in its own subtree into its team: 201
    expect((await w.f.add(w.A1, w.LA1, ua11b.id)).status).toBe(201);
    // C1: lead of TM(A1) and TS(A11)... user only in TS, add to TM: 201
    const L2 = await w.f.staff(); await w.f.put(w.A1, L2, "lead"); await w.f.put(w.B, L2, "lead");
    const onlyB2 = await w.f.inTeam(w.B); expect((await w.f.add(w.A1, L2, onlyB2.id)).status, "union of A1 and B subtrees").toBe(201);
    // lead adds as role lead too
    const x = await w.f.inTeam(w.A1); expect((await w.f.add(w.A, w.LA, x.id, "lead")).status).toBe(201);
    // first-team 403 for lead even when user exists only in leads' wider... (owner may)
    expect((await w.f.add(w.A, w.f.O, none.id)).status).toBe(201);
  });

  it("add: already_member 409 for any role combination, any actor with manage right", async () => {
    const w = await world();
    const u = await w.f.inTeam(w.A1, "member");
    for (const role of ["member", "lead"]) expectError(await w.f.add(w.A1, w.f.O, u.id, role), 409, "already_member");
    expectError(await w.f.add(w.A1, w.LA, u.id, "lead"), 409, "already_member");
    expectError(await w.f.add(w.A1, w.LA1, u.id, "member"), 409, "already_member");
    const l = await w.f.inTeam(w.A1, "lead"); expectError(await w.f.add(w.A1, w.f.O, l.id, "member"), 409, "already_member");
    // role unchanged
    const m = await api("GET", T(w.f.org, `/${w.A1}/members`), undefined, { token: w.f.O.token });
    expect(m.body.items.find((i: any) => i.user.id === l.id).role).toBe("lead");
    // multi-team allowed, one role per team
    expect((await w.f.add(w.B, w.f.O, u.id, "lead")).status).toBe(201);
  });

  it("remove: owner anywhere; lead in subtree with other team 204; last team 403 (self too); non-member 404; outside 403", async () => {
    const w = await world();
    const two = await w.f.inTeam(w.A1); await w.f.put(w.B, two, "member");
    // lead outside subtree
    expect((await w.f.rm(w.A1, w.LB, two.id)).status).toBe(403);
    expect((await w.f.rm(w.A1, w.LA1, two.id)).status).toBe(204); // has another team (B)
    const one = await w.f.inTeam(w.A11);
    expect((await w.f.rm(w.A11, w.LA1, one.id)).status, "last team: lead 403").toBe(403);
    expect((await w.f.rm(w.A11, w.LA, one.id)).status).toBe(403);
    expect((await w.f.rm(w.A11, w.LR, one.id)).status).toBe(403);
    // member/S0/N/anon
    for (const [n, who] of Object.entries({ M: w.M, S0: w.S0 })) expect((await w.f.rm(w.A11, who, one.id)).status, n).toBe(403);
    expectError(await w.f.rm(w.A11, w.N, one.id), 404);
    expectError(await w.f.rm(w.A11, anon as any, one.id), 401);
    // not in team: manager 404, no right 403
    const stranger = await w.f.staff();
    expect((await w.f.rm(w.A11, w.f.O, stranger.id)).status).toBe(404);
    expect((await w.f.rm(w.A11, w.LA1, stranger.id)).status).toBe(404);
    expect((await w.f.rm(w.A11, w.S0, stranger.id)).status).toBe(403);
    expect((await w.f.rm(w.A11, w.f.O, "usr_AAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
    // lead removes lead/member in subtree (user has another team)
    const l2 = await w.f.inTeam(w.A11, "lead"); await w.f.put(w.B, l2, "member");
    expect((await w.f.rm(w.A11, w.LA, l2.id)).status).toBe(204);
    // self removal: last team 403, non-last 204
    const self = await w.f.staff(); await w.f.put(w.A1, self, "lead");
    expect((await w.f.rm(w.A1, self, self.id)).status, "self last").toBe(403);
    await w.f.put(w.B, self, "member");
    expect((await w.f.rm(w.A1, self, self.id)).status, "self non-last").toBe(204);
    // owner removes from last team: 204
    expect((await w.f.rm(w.A11, w.f.O, one.id)).status).toBe(204);
    const m = await api("GET", T(w.f.org, `/${w.A11}/members`), undefined, { token: w.f.O.token });
    expect(m.body.items.find((i: any) => i.user.id === one.id)).toBeUndefined();
    expect((await w.f.rm(w.A11, w.f.O, one.id)).status).toBe(404);
  });

  it("org-member removal drops team rows; staff removed from last team stays org member", async () => {
    const w = await world();
    const u = await w.f.inTeam(w.A1); await w.f.put(w.B, u, "lead");
    expect((await api("DELETE", `/api/orgs/${w.f.org}/members/${u.id}`, undefined, { token: w.f.O.token })).status).toBe(204);
    for (const t of [w.A1, w.B]) {
      const m = await api("GET", T(w.f.org, `/${t}/members`), undefined, { token: w.f.O.token });
      expect(m.body.items.find((i: any) => i.user.id === u.id), t).toBeUndefined();
    }
    expectError(await api("GET", T(w.f.org), undefined, { token: u.token }), 404);
    expect((await w.f.add(w.A, w.f.O, u.id)).status).toBe(404);
    // re-add to org: has no stale team rows (can be added without 409)
    await api("POST", `/api/orgs/${w.f.org}/members`, { email: u.email, role: "staff" }, { token: w.f.O.token });
    expect((await w.f.add(w.A1, w.f.O, u.id)).status).toBe(201);
  });

  it("owner demoted: loses owner team rights; staff promoted to owner gains them", async () => {
    const w = await world();
    const o2 = await w.f.staff("owner");
    expect((await api("POST", T(w.f.org), { name: "r2" }, { token: o2.token })).status).toBe(201);
    expect((await api("PATCH", `/api/orgs/${w.f.org}/members/${o2.id}`, { role: "staff" }, { token: w.f.O.token })).status).toBe(200);
    expect((await api("POST", T(w.f.org), { name: "r3" }, { token: o2.token })).status).toBe(403);
    expect((await api("PATCH", `/api/orgs/${w.f.org}/members/${w.M.id}`, { role: "owner" }, { token: w.f.O.token })).status).toBe(200);
    expect((await api("POST", T(w.f.org), { name: "r4" }, { token: w.M.token })).status).toBe(201);
    expect((await api("DELETE", T(w.f.org, `/${w.B}`), undefined, { token: w.M.token })).status).toBe(204); // owner now; B is a leaf
  });
});

describe("constraints", () => {
  it("depth 5 ok, 6 -> 400 team_too_deep; move subtree too deep 400; cycle 400 team_cycle (before depth)", async () => {
    const f = await new Fx().init(); const o = f.O.token;
    const chain: string[] = []; for (let i = 0; i < 5; i++) chain.push(await f.team("L" + i, chain[i - 1]));
    expectError(await api("POST", T(f.org), { name: "L6", parent_team_id: chain[4] }, { token: o }), 400, "team_too_deep");
    // sibling chain of 2: X > X1 ; move X under chain[3] -> X at level 5, X1 at 6 -> too deep
    const X = await f.team("X"), X1 = await f.team("X1", X);
    expectError(await api("PATCH", T(f.org, `/${X}`), { parent_team_id: chain[3] }, { token: o }), 400, "team_too_deep");
    expect((await api("PATCH", T(f.org, `/${X}`), { parent_team_id: chain[2] }, { token: o })).status).toBe(200); // X level 4, X1 level 5
    expectError(await api("POST", T(f.org), { name: "no", parent_team_id: X1 }, { token: o }), 400, "team_too_deep");
    // leaf moved under level-4 parent is level 5 ok
    const Y = await f.team("Y"); expect((await api("PATCH", T(f.org, `/${Y}`), { parent_team_id: chain[3] }, { token: o })).status).toBe(200);
    // lead creating a 6th level: depth 400 not 403
    const lead = await f.staff(); await f.put(chain[4], lead, "lead");
    expectError(await api("POST", T(f.org), { name: "n", parent_team_id: chain[4] }, { token: lead.token }), 400, "team_too_deep");
    // cycles
    expectError(await api("PATCH", T(f.org, `/${chain[0]}`), { parent_team_id: chain[0] }, { token: o }), 400, "team_cycle");
    expectError(await api("PATCH", T(f.org, `/${chain[0]}`), { parent_team_id: chain[1] }, { token: o }), 400, "team_cycle");
    expectError(await api("PATCH", T(f.org, `/${chain[0]}`), { parent_team_id: chain[4] }, { token: o }), 400, "team_cycle"); // cycle wins over depth
    expectError(await api("PATCH", T(f.org, `/${chain[1]}`), { parent_team_id: chain[3] }, { token: o }), 400, "team_cycle");
    // same parent is fine
    expect((await api("PATCH", T(f.org, `/${chain[1]}`), { parent_team_id: chain[0] }, { token: o })).status).toBe(200);
    // name+parent together
    const r = await api("PATCH", T(f.org, `/${Y}`), { name: "Y2", parent_team_id: null }, { token: o }); expect(r.status).toBe(200); expect(r.body.team).toMatchObject({ name: "Y2", parent_team_id: null });
  });

  it("delete order: leaf first, then parent 204; team_not_empty only with children", async () => {
    const f = await new Fx().init(); const o = f.O.token;
    const P = await f.team("P"), C = await f.team("C", P); const m = await f.inTeam(P);
    expectError(await api("DELETE", T(f.org, `/${P}`), undefined, { token: o }), 409, "team_not_empty");
    expect((await api("DELETE", T(f.org, `/${C}`), undefined, { token: o })).status).toBe(204);
    expect((await api("DELETE", T(f.org, `/${P}`), undefined, { token: o })).status).toBe(204); // members don't block
    expect((await api("GET", T(f.org), undefined, { token: o })).body.items.length).toBe(0);
    void m;
  });

  it("pagination of teams and members lists", async () => {
    const f = await new Fx().init(); const o = f.O.token; const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await f.team("p" + i));
    for (let i = 0; i < 4; i++) await f.inTeam(ids[0]);
    for (const p of [T(f.org), T(f.org, `/${ids[0]}/members`)]) {
      const seen = new Set<string>(); let cur: string | null = null, pages = 0;
      do { const r: any = await api("GET", `${p}?limit=2${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`, undefined, { token: o }); expect(r.status).toBe(200); expect(r.body.items.length).toBeLessThanOrEqual(2); for (const it of r.body.items) { const k = it.id ?? it.user.id; expect(seen.has(k)).toBe(false); seen.add(k); } cur = r.body.next_cursor; pages++; } while (cur && pages < 10);
      expect((await api("GET", `${p}?limit=101`, undefined, { token: o })).status).toBe(200);
      expect(seen.size).toBe(p === T(f.org) ? 5 : 4); expect(pages).toBeGreaterThan(1);
      for (const q of ["limit=0", "limit=-1", "limit=abc", "limit=1&limit=2", "cursor=garbage", "limit=1.5"]) { const r = await api("GET", `${p}?${q}`, undefined, { token: o }); expect(r.status, `${p} ${q}`).toBe(400); }
    }
  });

  it("parallel adds of the same user: exactly one 201, rest 409", async () => {
    const f = await new Fx().init(); const A = await f.team("A"); const u = await f.staff();
    const rs = await parallel(12, (i) => f.add(A, f.O, u.id, i % 2 ? "lead" : "member"));
    expect(rs.filter(r => r.status === 201).length).toBe(1); expect(rs.filter(r => r.status === 409).length).toBe(11);
    expect(rs.filter(r => r.status >= 500).length).toBe(0);
  });

  it("parallel moves never create a cycle or exceed depth 5", async () => {
    for (let round = 0; round < 6; round++) {
      const f = await new Fx().init(); const o = f.O.token;
      const a = await f.team("a"), b = await f.team("b"), c = await f.team("c"), d = await f.team("d");
      const rs = await parallel(8, (i) => api("PATCH", T(f.org, `/${[a, b, c, d][i % 4]}`), { parent_team_id: [b, c, d, a][i % 4] }, { token: o }));
      expect(rs.filter(r => r.status >= 500).length).toBe(0);
      const all = (await api("GET", T(f.org), undefined, { token: o })).body.items as any[];
      const par = new Map(all.map(t => [t.id, t.parent_team_id]));
      for (const t of all) { let n = 0, cur: any = t.id; while (cur) { cur = par.get(cur); if (++n > 5) throw new Error("cycle or depth>5 in DB round " + round); } }
    }
  });

  it("parallel moves/creates never exceed depth 5", async () => {
    const f = await new Fx().init(); const o = f.O.token;
    const ch: string[] = []; for (let i = 0; i < 3; i++) ch.push(await f.team("c" + i, ch[i - 1]));
    const xs: string[] = []; for (let i = 0; i < 4; i++) { const x = await f.team("x" + i); xs.push(await f.team("xx" + i, x)); }
    // each move puts a 2-level subtree under ch[2] (level 3) -> level 4,5 ok; creating under them -> too deep
    await parallel(8, (i) => i < 4 ? api("PATCH", T(f.org, `/${xs[i]}`), { parent_team_id: ch[2] }, { token: o }) : api("POST", T(f.org), { name: "n", parent_team_id: xs[i - 4] }, { token: o }));
    const all = (await api("GET", T(f.org), undefined, { token: o })).body.items as any[];
    const par = new Map(all.map(t => [t.id, t.parent_team_id]));
    for (const t of all) { let n = 1, cur: any = par.get(t.id); while (cur) { n++; cur = par.get(cur); } expect(n).toBeLessThanOrEqual(5); }
  });
});
