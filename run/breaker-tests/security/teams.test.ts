import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|\$argon2|password_hash|at \S+ \(/i);
const reg = async () => { const email = uniqueEmail("t"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string, id: r.body.user?.id as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const T = (o: any, p = "") => `/api/orgs/${o.id}/teams${p}`;
let O: any, L: any, L2: any, M: any, S: any, X: any, N: any, Z: any, org: any, orgX: any;
let root: any, child: any, grand: any, sib: any;
const mk = async (name: string, parent?: string, tok = O.token) => (await api("POST", T(org), parent ? { name, parent_team_id: parent } : { name }, { token: tok })).body.team;
const add = (team: any, user: any, role: string, tok: string, o = org) => api("POST", T(o, `/${team.id}/members`), { user_id: user.id, role }, { token: tok });

beforeAll(async () => {
  [O, L, L2, M, S, X, N, Z] = await Promise.all([reg(), reg(), reg(), reg(), reg(), reg(), reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: O.token })).body.org;
  orgX = (await api("POST", "/api/orgs", { name: "X", slug: slug() }, { token: X.token })).body.org;
  for (const u of [L, L2, M, S, N]) expect((await api("POST", `/api/orgs/${org.id}/members`, { email: u.email, role: "staff" }, { token: O.token })).status).toBe(201);
  root = await mk("root"); child = await mk("child", root.id); grand = await mk("grand", child.id); sib = await mk("sib", root.id);
  expect(grand?.id).toBeTruthy();
  // L leads child; M member of grand; L2 lead of sib; S member of root; N in no team
  expect((await add(child, L, "lead", O.token)).status).toBe(201);
  expect((await add(grand, M, "member", O.token)).status).toBe(201);
  expect((await add(sib, L2, "lead", O.token)).status).toBe(201);
  expect((await add(root, S, "member", O.token)).status).toBe(201);
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("X75 privilege escalation via teams", () => {
  it("lead adds self / others as lead of ancestor -> 403", async () => {
    for (const u of [L, M, N]) { const r = await add(root, u, "lead", L.token); expect(r.status).toBe(403); noLeak(r.text); }
    expect([403, 409]).toContain((await add(root, L, "member", L.token)).status);
    const g = await api("GET", T(org, `/${root.id}/members`), undefined, { token: O.token });
    expect(g.body.items.map((i: any) => i.role === "lead" ? 1 : 0).reduce((a: number, b: number) => a + b, 0)).toBe(0);
  });
  it("lead adds to sibling team -> 403; sibling's user from outside subtree -> 403", async () => {
    expect((await add(sib, L, "lead", L.token)).status).toBe(403);
    expect((await add(grand, L2, "member", L.token)).status).toBe(403); // L2 is in sibling subtree only
    expect((await add(grand, S, "member", L.token)).status).toBe(403); // S only in root (ancestor)
    expect((await add(grand, N, "member", L.token)).status).toBe(403); // no team
  });
  it("legit: lead adds in-subtree user to own subtree (control)", async () => {
    expect((await add(child, M, "lead", L.token)).status).toBe(201); // M is in grand (subtree)
    // now M leads child: M may NOT escalate to root
    expect((await add(root, M, "lead", M.token)).status).toBe(403);
    expect((await add(root, N, "member", M.token)).status).toBe(403);
  });
  it("plain member / staff cannot add or remove", async () => {
    expect((await add(grand, N, "member", S.token)).status).toBe(403);
    expect((await add(root, S, "lead", S.token)).status).toBe(403);
    expect((await api("DELETE", T(org, `/${root.id}/members/${S.id}`), undefined, { token: S.token })).status).toBe(403);
    expect((await api("DELETE", T(org, `/${child.id}/members/${L.id}`), undefined, { token: L2.token })).status).toBe(403);
  });
  it("staff / lead cannot create root teams, PATCH, DELETE; lead cannot create child under non-led team", async () => {
    for (const t of [L.token, S.token, N.token]) expect((await api("POST", T(org), { name: "r" }, { token: t })).status).toBe(403);
    expect((await api("POST", T(org), { name: "c", parent_team_id: sib.id }, { token: L.token })).status).toBe(403);
    for (const t of [L.token, S.token]) {
      expect((await api("PATCH", T(org, `/${grand.id}`), { parent_team_id: null }, { token: t })).status).toBe(403);
      expect((await api("PATCH", T(org, `/${grand.id}`), { name: "pwn" }, { token: t })).status).toBe(403);
      expect((await api("DELETE", T(org, `/${sib.id}`), undefined, { token: t })).status).toBe(403);
    }
    const g = await api("GET", T(org, `/${grand.id}`), undefined, { token: O.token });
    expect([200, 404, 405]).toContain(g.status);
  });
  it("lead can create child under led team, not above", async () => {
    const r = await api("POST", T(org), { name: "ok", parent_team_id: grand.id }, { token: L.token });
    expect(r.status).toBe(201);
  });
});

describe("X76/X83 cross-org, enumeration, mass assignment", () => {
  it("other-org caller: 404 on every team route, same shape as missing", async () => {
    const miss = `/api/orgs/${org.id}/teams/team_AAAAAAAAAAAAAAAAAAAAAA`;
    const routes: [string, string, any][] = [["GET", T(org), undefined], ["POST", T(org), { name: "x" }], ["GET", T(org, `/${root.id}/members`), undefined],
      ["POST", T(org, `/${root.id}/members`), { user_id: X.id, role: "lead" }], ["PATCH", T(org, `/${root.id}`), { name: "x" }], ["DELETE", T(org, `/${root.id}`), undefined],
      ["DELETE", T(org, `/${root.id}/members/${S.id}`), undefined]];
    for (const [m, p, b] of routes) { const r = await api(m, p, b, { token: X.token }); expect(r.status, `${m} ${p}`).toBe(404); noLeak(r.text); }
    void miss;
  });
  it("own org with other org's team id / user id -> 404 and no leak", async () => {
    const xr = (await api("POST", T(orgX), { name: "xr" }, { token: X.token })).body.team;
    expect(xr?.id).toBeTruthy();
    const r = await api("GET", T(org, `/${xr.id}/members`), undefined, { token: O.token }); expect(r.status).toBe(404);
    expect((await api("PATCH", T(org, `/${xr.id}`), { name: "z" }, { token: O.token })).status).toBe(404);
    expect((await api("DELETE", T(org, `/${xr.id}`), undefined, { token: O.token })).status).toBe(404);
    expect((await api("POST", T(org), { name: "c", parent_team_id: xr.id }, { token: O.token })).status).toBe(404);
    expect((await api("PATCH", T(org, `/${root.id}`), { parent_team_id: xr.id }, { token: O.token })).status).toBe(404);
    // user from another org (X not in org) vs unknown id: identical response
    const a = await add(root, X, "member", O.token); const b = await add(root, { id: "usr_AAAAAAAAAAAAAAAAAAAAAA" }, "member", O.token);
    expect(a.status).toBe(404); expect(b.status).toBe(404); expect(a.body.error.code).toBe(b.body.error.code); expect(a.body.error.message).toBe(b.body.error.message);
    // lists never contain foreign teams
    const l = await api("GET", T(org), undefined, { token: O.token });
    expect(l.text).not.toContain(xr.id);
    expect((await api("GET", T(orgX), undefined, { token: X.token })).text).not.toContain(root.id);
  });
  it("add-member enumeration: non-manager gets 403 regardless of user_id existence", async () => {
    const a = await add(root, X, "member", L.token), b = await add(root, { id: "usr_AAAAAAAAAAAAAAAAAAAAAA" }, "member", L.token), c = await add(root, N, "member", L.token);
    expect([a.status, b.status, c.status]).toEqual([403, 403, 403]);
    expect(a.text).toBe(b.text);
  });
  it("mass assignment ignored: org_id, depth, id, created_at, role escalation", async () => {
    const r = await api("POST", T(org), { name: "mass", org_id: orgX.id, depth: 1, id: "team_AAAAAAAAAAAAAAAAAAAAAA", parent_team_id: grand.id, created_at: "2000-01-01T00:00:00Z" }, { token: O.token });
    if (r.status === 201) { expect(r.body.team.org_id).toBe(org.id); expect(r.body.team.id).not.toBe("team_AAAAAAAAAAAAAAAAAAAAAA"); expect(r.body.team.parent_team_id).toBe(grand.id); }
    else expect(r.status).toBe(400);
    expect((await api("GET", T(orgX), undefined, { token: X.token })).text).not.toContain("mass");
    const p = await api("PATCH", T(org, `/${sib.id}`), { name: "sib", org_id: orgX.id }, { token: O.token });
    expect([200, 400]).toContain(p.status);
    expect((await api("GET", T(orgX), undefined, { token: X.token })).text).not.toContain(sib.id);
    const m = await api("POST", T(org, `/${root.id}/members`), { user_id: N.id, role: "member", org_role: "owner", is_owner: true, team_id: sib.id }, { token: O.token });
    expect([201, 400]).toContain(m.status);
    if (m.status === 201) expect(m.body.team_id).toBe(root.id);
    expect((await api("PATCH", `/api/orgs/${org.id}/members/${O.id}`, { role: "owner" }, { token: N.token })).status).toBe(403);
    const mem = await api("GET", `/api/orgs/${org.id}/members`, undefined, { token: O.token });
    expect(mem.body.items.find((i: any) => (i.user?.id ?? i.user) === N.id).role).toBe("staff");
  });
  it("invalid roles / types -> 400, never 500", async () => {
    for (const role of ["owner", "admin", "LEAD", "", null, 1, ["lead"], { a: 1 }, "lead ", "__proto__", "lead\u0000"]) {
      const r = await api("POST", T(org, `/${root.id}/members`), { user_id: Z.id, role }, { token: O.token });
      expect(r.status, JSON.stringify(role)).toBe(400); noLeak(r.text);
    }
    for (const uidv of [null, 1, [], {}, "x'--", "u\u0000"]) {
      const r = await api("POST", T(org, `/${root.id}/members`), { user_id: uidv, role: "member" }, { token: O.token });
      expect([400, 404]).toContain(r.status); noLeak(r.text);
    }
    for (const n of [null, 1, [], {}, "", "a".repeat(201), "a\u0000b"]) {
      const r = await api("POST", T(org), { name: n }, { token: O.token }); expect(r.status, JSON.stringify(n)).toBe(400);
    }
    for (const p of [1, "", [], {}, "x'--", "a\u0000"]) {
      const r = await api("POST", T(org), { name: "p", parent_team_id: p }, { token: O.token }); expect([400, 404], JSON.stringify(p)).toContain(r.status); noLeak(r.text);
    }
    // X86 says null parent only on PATCH; POST null accepted as root (observed 201) -- recorded in break file, not asserted
    expect((await api("POST", T(org), "notjson" as any, { token: O.token })).status).toBeLessThan(500);
  });
  it("SQL injection in names and path params", async () => {
    const inj = "x'; DROP TABLE teams;--";
    const r = await api("POST", T(org), { name: inj }, { token: O.token }); expect(r.status).toBe(201); expect(r.body.team.name).toBe(inj);
    for (const id of ["' OR '1'='1", "1; SELECT pg_sleep(5)", "%27", "a".repeat(5000), "../x", "\u0000"]) {
      for (const [m, p] of [["GET", `/${encodeURIComponent(id)}/members`], ["PATCH", `/${encodeURIComponent(id)}`], ["DELETE", `/${encodeURIComponent(id)}`], ["DELETE", `/${root.id}/members/${encodeURIComponent(id)}`]] as const) {
        const x = await api(m, T(org, p), m === "PATCH" ? { name: "q" } : undefined, { token: O.token });
        expect([400, 404, 414], `${m} ${p.slice(0, 40)}`).toContain(x.status); noLeak(x.text);
      }
    }
    expect((await api("GET", T(org), undefined, { token: O.token })).status).toBe(200);
  });
  it("auth: missing/garbage token -> 401 on team routes", async () => {
    for (const tok of [undefined, "", "garbage", "a.b.c"]) {
      expect((await api("GET", T(org), undefined, tok === undefined ? {} : { token: tok })).status).toBe(401);
      expect((await api("POST", T(org, `/${root.id}/members`), { user_id: N.id, role: "lead" }, tok === undefined ? {} : { token: tok })).status).toBe(401);
    }
  });
});

describe("X73/X76 structure abuse", () => {
  it("parallel PATCHes cannot create a cycle or exceed depth", async () => {
    const a = await mk("ca"), b = await mk("cb", a.id), c = await mk("cc", b.id);
    const rs = await Promise.all([
      api("PATCH", T(org, `/${a.id}`), { parent_team_id: c.id }, { token: O.token }),
      api("PATCH", T(org, `/${b.id}`), { parent_team_id: c.id }, { token: O.token }),
      api("PATCH", T(org, `/${a.id}`), { parent_team_id: b.id }, { token: O.token }),
      api("PATCH", T(org, `/${c.id}`), { parent_team_id: a.id }, { token: O.token }),
    ]);
    for (const r of rs) expect(r.status).toBeLessThan(500);
    const all = (await api("GET", T(org) + "?limit=200", undefined, { token: O.token })).body.items as any[];
    const byId = new Map(all.map(t => [t.id, t]));
    for (const t of all) { let d = 1, cur = t; const seen = new Set<string>(); while (cur.parent_team_id) { expect(seen.has(cur.id)).toBe(false); seen.add(cur.id); cur = byId.get(cur.parent_team_id); expect(cur).toBeTruthy(); d++; } expect(d).toBeLessThanOrEqual(5); }
  });
  it("parallel deep moves: depth never exceeds 5", async () => {
    const r1 = await mk("d1"); const r2 = await mk("e1");
    let p = r1; for (let i = 2; i <= 4; i++) p = await mk("d" + i, p.id);
    let q = r2; q = await mk("e2", q.id);
    // moving e1 (height 2) under d4 (level 4) is too deep; moving e2 under d4 gives level 5 ok -- race both
    await Promise.all([api("PATCH", T(org, `/${r2.id}`), { parent_team_id: p.id }, { token: O.token }), api("PATCH", T(org, `/${q.id}`), { parent_team_id: p.id }, { token: O.token })]);
    const all = (await api("GET", T(org) + "?limit=200", undefined, { token: O.token })).body.items as any[];
    const byId = new Map(all.map(t => [t.id, t]));
    for (const t of all) { let d = 1, cur = t; while (cur.parent_team_id) { cur = byId.get(cur.parent_team_id); d++; if (d > 20) break; } expect(d).toBeLessThanOrEqual(5); }
  });
  it("parallel add-member burst: no 5xx, one 201", async () => {
    const rs = await parallel(10, () => add(root, Z, "member", O.token));
    expect(rs.filter(r => r.status === 201).length).toBeLessThanOrEqual(1);
    for (const r of rs) expect(r.status).toBeLessThan(500);
  });
});

describe("X73 last-team / X83 removal", () => {
  it("lead cannot remove a user's last team (nor own); removed org member loses team rows", async () => {
    // M is in grand and child (2 teams): lead removal of one is allowed (non-last); then it is the last -> 403
    expect((await api("DELETE", T(org, `/${grand.id}/members/${M.id}`), undefined, { token: L.token })).status).toBe(204);
    expect((await api("DELETE", T(org, `/${child.id}/members/${L.id}`), undefined, { token: L.token })).status).toBe(403); // self-removal from last team
    const n = await reg(); await api("POST", `/api/orgs/${org.id}/members`, { email: n.email, role: "staff" }, { token: O.token });
    await add(grand, n, "member", O.token);
    const r = await api("DELETE", T(org, `/${grand.id}/members/${n.id}`), undefined, { token: L.token }); expect(r.status).toBe(403);
    expect((await api("DELETE", `/api/orgs/${org.id}/members/${n.id}`, undefined, { token: O.token })).status).toBe(204);
    expect((await api("POST", `/api/orgs/${org.id}/members`, { email: n.email, role: "staff" }, { token: O.token })).status).toBe(201);
    const g = await api("GET", T(org, `/${grand.id}/members`), undefined, { token: O.token });
    expect(g.text).not.toContain(n.id);
    // re-added user, in no team: a lead cannot add them (403, no team)
    expect((await add(grand, n, "member", L.token)).status).toBe(403);
  });
  it("sole owner removal from teams / deleting a team with members leaves no dangling access", async () => {
    const t = await mk("tmp"); await add(t, N, "lead", O.token);
    expect((await api("DELETE", T(org, `/${t.id}`), undefined, { token: O.token })).status).toBe(204);
    expect((await api("POST", T(org, `/${t.id}/members`), { user_id: Z.id, role: "member" }, { token: N.token })).status).toBe(404);
  });
});
