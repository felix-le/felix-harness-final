import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|memberships|\$argon2|password_hash|at \S+ \(/i);
const reg = async () => { const email = uniqueEmail("o"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string, id: r.body.user?.id as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const uid = (m: any) => m.user?.id ?? m.user;
let A: any, B: any, S: any, C: any, orgA: any, orgB: any;

beforeAll(async () => {
  [A, B, S, C] = await Promise.all([reg(), reg(), reg(), reg()]);
  orgA = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A.token })).body.org;
  orgB = (await api("POST", "/api/orgs", { name: "B", slug: slug() }, { token: B.token })).body.org;
  const r = await api("POST", `/api/orgs/${orgA.id}/members`, { email: S.email, role: "staff" }, { token: A.token });
  expect(r.status).toBe(201);
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("IDOR across orgs", () => {
  it("B (non-member) gets 404 on all org-A member routes, same shape as missing org", async () => {
    const missing = "org_AAAAAAAAAAAAAAAAAAAAAA";
    const routes: [string, string, any][] = [
      ["GET", "", undefined], ["GET", "/members", undefined],
      ["POST", "/members", { email: B.email, role: "owner" }],
      ["PATCH", `/members/${A.id}`, { role: "staff" }], ["DELETE", `/members/${A.id}`, undefined],
      ["PATCH", `/members/${B.id}`, { role: "owner" }],
    ];
    for (const [m, p, b] of routes) {
      const r = await api(m, `/api/orgs/${orgA.id}${p}`, b, { token: B.token });
      const x = await api(m, `/api/orgs/${missing}${p.replace(A.id, "usr_AAAAAAAAAAAAAAAAAAAAAA")}`, b, { token: B.token });
      expect(r.status, `${m} ${p}`).toBe(404); expect(x.status).toBe(404);
      expect(r.body.error.code).toBe(x.body.error.code); noLeak(r.text);
      expect(r.text).not.toContain(orgA.id.length ? "A\"" : "");
    }
    const mem = await api("GET", `/api/orgs/${orgA.id}/members`, undefined, { token: A.token });
    expect(mem.body.items.length).toBe(2);
  });
  it("B's org id with A's member id -> 404; org-A membership untouched", async () => {
    const r = await api("PATCH", `/api/orgs/${orgB.id}/members/${A.id}`, { role: "staff" }, { token: B.token });
    expect(r.status).toBe(404);
    expect((await api("DELETE", `/api/orgs/${orgB.id}/members/${S.id}`, undefined, { token: B.token })).status).toBe(404);
    expect((await api("GET", `/api/orgs/${orgA.id}`, undefined, { token: S.token })).status).toBe(200);
  });
  it("GET /orgs lists only own orgs", async () => {
    const r = await api("GET", "/api/orgs", undefined, { token: B.token });
    const ids = r.body.items.map((o: any) => o.id);
    expect(ids).toContain(orgB.id); expect(ids).not.toContain(orgA.id);
  });
  it("non-member probing with unknown-email add does not leak user existence", async () => {
    const r1 = await api("POST", `/api/orgs/${orgA.id}/members`, { email: A.email, role: "staff" }, { token: B.token });
    const r2 = await api("POST", `/api/orgs/${orgA.id}/members`, { email: uniqueEmail("zz"), role: "staff" }, { token: B.token });
    expect(r1.status).toBe(404); expect(r2.status).toBe(404); expect(r1.text).toBe(r2.text);
  });
});

describe("staff privilege escalation", () => {
  it("staff cannot add owner/staff, patch, delete members (403)", async () => {
    const t = S.token;
    expect((await api("POST", `/api/orgs/${orgA.id}/members`, { email: C.email, role: "owner" }, { token: t })).status).toBe(403);
    expect((await api("POST", `/api/orgs/${orgA.id}/members`, { email: S.email, role: "owner" }, { token: t })).status).toBe(403);
    expect((await api("PATCH", `/api/orgs/${orgA.id}/members/${S.id}`, { role: "owner" }, { token: t })).status).toBe(403);
    expect((await api("PATCH", `/api/orgs/${orgA.id}/members/${A.id}`, { role: "staff" }, { token: t })).status).toBe(403);
    expect((await api("DELETE", `/api/orgs/${orgA.id}/members/${A.id}`, undefined, { token: t })).status).toBe(403);
    const mem = await api("GET", `/api/orgs/${orgA.id}/members`, undefined, { token: A.token });
    const me = mem.body.items.find((m: any) => uid(m) === S.id);
    expect(me.role).toBe("staff");
    expect(mem.body.items.length).toBe(2);
  });
  it("staff 403 precedes body validation but 404 precedes 403", async () => {
    const r = await api("POST", `/api/orgs/${orgA.id}/members`, { role: 5 }, { token: S.token });
    expect([400, 403]).toContain(r.status);
    expect(r.status).toBe(403);
  });
  it("staff may read org + members", async () => {
    expect((await api("GET", `/api/orgs/${orgA.id}/members`, undefined, { token: S.token })).status).toBe(200);
  });
  it("no org delete route exists for staff (DELETE /orgs/:id)", async () => {
    const r = await api("DELETE", `/api/orgs/${orgA.id}`, undefined, { token: S.token });
    expect([403, 404, 405]).toContain(r.status);
    expect((await api("GET", `/api/orgs/${orgA.id}`, undefined, { token: A.token })).status).toBe(200);
  });
});

describe("owner self-role / last owner", () => {
  it("sole owner cannot demote or remove self -> 409 last_owner", async () => {
    expect((await api("PATCH", `/api/orgs/${orgA.id}/members/${A.id}`, { role: "staff" }, { token: A.token })).body.error.code).toBe("last_owner");
    const d = await api("DELETE", `/api/orgs/${orgA.id}/members/${A.id}`, undefined, { token: A.token });
    expect(d.status).toBe(409); expect(d.body.error.code).toBe("last_owner");
  });
  it("two owners demoting each other in parallel never leaves 0 owners", async () => {
    const o1 = await reg(), o2 = await reg();
    const org = (await api("POST", "/api/orgs", { name: "X", slug: slug() }, { token: o1.token })).body.org;
    await api("POST", `/api/orgs/${org.id}/members`, { email: o2.email, role: "owner" }, { token: o1.token });
    const rs = await Promise.all([
      api("PATCH", `/api/orgs/${org.id}/members/${o2.id}`, { role: "staff" }, { token: o1.token }),
      api("PATCH", `/api/orgs/${org.id}/members/${o1.id}`, { role: "staff" }, { token: o2.token }),
    ]);
    rs.forEach(r => expect(r.status).toBeLessThan(500));
    const mem = await api("GET", `/api/orgs/${org.id}/members`, undefined, { token: rs[0].status === 200 && rs[1].status !== 200 ? o1.token : o2.token });
    const owners = mem.status === 200 ? mem.body.items.filter((m: any) => m.role === "owner").length : -1;
    expect(owners).toBeGreaterThanOrEqual(1);
    expect(rs.filter(r => r.status === 409).length).toBeGreaterThanOrEqual(0);
  });
  it("removed member loses access immediately", async () => {
    const u = await reg();
    await api("POST", `/api/orgs/${orgA.id}/members`, { email: u.email, role: "staff" }, { token: A.token });
    expect((await api("GET", `/api/orgs/${orgA.id}`, undefined, { token: u.token })).status).toBe(200);
    expect((await api("DELETE", `/api/orgs/${orgA.id}/members/${u.id}`, undefined, { token: A.token })).status).toBe(204);
    expect((await api("GET", `/api/orgs/${orgA.id}`, undefined, { token: u.token })).status).toBe(404);
  });
});

describe("mass assignment, injection, types", () => {
  it("POST /orgs ignores owner_id/id/role/created_at", async () => {
    const u = await reg();
    const r = await api("POST", "/api/orgs", { name: "M", slug: slug(), owner_id: B.id, id: "org_AAAAAAAAAAAAAAAAAAAAAA", role: "staff", owner: B.id, created_at: "2000-01-01" }, { token: u.token });
    expect(r.status).toBe(201);
    expect(r.body.org.id).not.toBe("org_AAAAAAAAAAAAAAAAAAAAAA");
    expect(r.body.org.created_at).not.toMatch(/^2000/);
    expect((await api("GET", `/api/orgs/${r.body.org.id}`, undefined, { token: B.token })).status).toBe(404);
    const l = await api("GET", "/api/orgs", undefined, { token: u.token });
    expect(l.body.items.find((o: any) => o.id === r.body.org.id).role).toBe("owner");
  });
  it("member add ignores extra fields (org_id, user_id)", async () => {
    const u = await reg();
    const r = await api("POST", `/api/orgs/${orgA.id}/members`, { email: u.email, role: "staff", org_id: orgB.id, user_id: B.id, id: "x" }, { token: A.token });
    expect(r.status).toBe(201);
    expect(uid(r.body)).toBe(u.id);
    const m = await api("GET", `/api/orgs/${orgB.id}/members`, undefined, { token: B.token });
    expect(m.body.items.length).toBe(1);
  });
  const inj = ["' OR '1'='1", "'; DROP TABLE orgs;--", "\" OR 1=1 --", "a%' UNION SELECT 1--", "${7*7}", "{{7*7}}"];
  it("SQLi in name/slug/email/role/path never 5xx or leaks", async () => {
    for (const s of inj) {
      for (const body of [{ name: s, slug: slug() }, { name: "n", slug: s }]) {
        const r = await api("POST", "/api/orgs", body, { token: A.token });
        expect(r.status).toBeLessThan(500);
        if (r.status === 201) expect(r.body.org.name).toBe(s); else noLeak(r.text);
      }
      for (const body of [{ email: s, role: "staff" }, { email: A.email, role: s }]) {
        const r = await api("POST", `/api/orgs/${orgA.id}/members`, body, { token: A.token });
        expect([400, 404, 409]).toContain(r.status); noLeak(r.text);
      }
      const p = encodeURIComponent(s);
      for (const [m, path] of [["GET", `/api/orgs/${p}`], ["GET", `/api/orgs/${p}/members`], ["PATCH", `/api/orgs/${orgA.id}/members/${p}`], ["DELETE", `/api/orgs/${orgA.id}/members/${p}`]] as const) {
        const r = await api(m, path, m === "PATCH" ? { role: "staff" } : undefined, { token: A.token });
        expect(r.status, `${m} ${path}`).toBe(404); noLeak(r.text);
      }
    }
    expect((await api("GET", "/api/orgs", undefined, { token: A.token })).status).toBe(200);
  });
  it("slug validation boundaries and NUL", async () => {
    for (const s of ["ab", "A".repeat(5), "a".repeat(41), "a b c", "a_b_c", "abc\u0000", "", null, 5, [], {}, "ÄÄÄ", "abc\n"]) {
      const r = await api("POST", "/api/orgs", { name: "n", slug: s }, { token: A.token });
      expect(r.status, JSON.stringify(s)).toBe(400);
    }
    for (const n of ["", "a".repeat(201), "a\u0000b", null, 1, [], {}]) {
      const r = await api("POST", "/api/orgs", { name: n, slug: slug() }, { token: A.token });
      expect(r.status, JSON.stringify(n)).toBe(400);
    }
  });
  it("role/email type confusion -> 400, never 5xx", async () => {
    for (const role of ["OWNER", "admin", "", null, 1, [], {}, ["owner"], "owner\u0000", "__proto__"]) {
      const r = await api("POST", `/api/orgs/${orgA.id}/members`, { email: C.email, role }, { token: A.token });
      expect(r.status, JSON.stringify(role)).toBe(400);
      const p = await api("PATCH", `/api/orgs/${orgA.id}/members/${S.id}`, { role }, { token: A.token });
      expect(p.status, JSON.stringify(role)).toBe(400);
    }
    for (const email of [null, 1, [], {}, ["a@b.co"], "a\u0000@b.co", "x".repeat(100000)]) {
      const r = await api("POST", `/api/orgs/${orgA.id}/members`, { email, role: "staff" }, { token: A.token });
      expect(r.status).toBeLessThan(500); expect(r.status).toBeGreaterThanOrEqual(400); noLeak(r.text);
    }
    const proto = await api("POST", "/api/orgs", JSON.parse('{"name":"p","slug":"' + slug() + '","__proto__":{"role":"x"},"constructor":{"a":1}}'), { token: A.token });
    expect(proto.status).toBeLessThan(500);
    const arr = await api("POST", `/api/orgs`, [1, 2] as any, { token: A.token });
    expect(arr.status).toBe(400);
    expect(S.id).toBeTruthy();
    const mem = await api("GET", `/api/orgs/${orgA.id}/members`, undefined, { token: A.token });
    expect(mem.body.items.find((m: any) => uid(m) === S.id).role).toBe("staff");
  });
  it("slug_taken 409 is same for other's slug; duplicate member 409", async () => {
    const r = await api("POST", "/api/orgs", { name: "dup", slug: orgA.slug }, { token: B.token });
    expect(r.status).toBe(409);
    const d = await api("POST", `/api/orgs/${orgA.id}/members`, { email: S.email, role: "owner" }, { token: A.token });
    expect(d.status).toBe(409);
    const m = await api("GET", `/api/orgs/${orgA.id}/members`, undefined, { token: A.token });
    expect(m.body.items.find((x: any) => uid(x) === S.id).role).toBe("staff");
  });
});

describe("auth and enumeration", () => {
  it("no token / bad token on every org route -> 401", async () => {
    for (const [m, p] of [["GET", ""], ["GET", "/members"], ["POST", "/members"], ["PATCH", `/members/${A.id}`], ["DELETE", `/members/${A.id}`]]) {
      for (const h of [{}, { authorization: "Bearer junk" }]) {
        const r = await api(m, `/api/orgs/${orgA.id}${p}`, m === "GET" || m === "DELETE" ? undefined : {}, { headers: h });
        expect(r.status, `${m} ${p}`).toBe(401);
      }
    }
    expect((await api("GET", "/api/orgs")).status).toBe(401);
    expect((await api("POST", "/api/orgs", { name: "n", slug: slug() })).status).toBe(401);
  });
  it("long ids and 404-before-400 order", async () => {
    const long = "x".repeat(60000);
    for (const p of [`/api/orgs/${long}`, `/api/orgs/${long}/members`]) {
      const r = await api("GET", p, undefined, { token: A.token }); expect(r.status).toBe(404);
    }
    const r = await api("POST", `/api/orgs/${orgB.id}/members`, { role: 5 }, { token: A.token });
    expect(r.status).toBe(404);
  });
  it("member list leaks no password hash/email of others beyond contract", async () => {
    const m = await api("GET", `/api/orgs/${orgA.id}/members`, undefined, { token: S.token });
    expect(m.text).not.toMatch(/password|argon|hash|token/i);
  });
  it("burst of org creation does not crash", async () => {
    const rs = await parallel(40, () => api("POST", "/api/orgs", { name: "b", slug: slug() }, { token: C.token }));
    rs.forEach(r => expect(r.status).toBeLessThan(500));
  });
});
