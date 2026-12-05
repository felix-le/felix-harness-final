import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";

const PW = "secret12345";
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("o"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const mkOrg = async (u: { token: string }) => (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
const addM = (org: string, owner: { token: string }, email: string, role: any) => api("POST", `/api/orgs/${org}/members`, { email, role }, { token: owner.token });

describe("orgs", () => {
  it("create 201, fields exact, creator owner; list has role", async () => {
    const u = await user(); const sl = slug();
    const r = await api("POST", "/api/orgs", { name: "Org", slug: sl }, { token: u.token });
    expect(r.status).toBe(201);
    expect(Object.keys(r.body.org).sort()).toEqual(["created_at", "id", "name", "slug"]);
    expect(r.body.org.id).toMatch(/^org_[A-Za-z0-9_-]{22}$/);
    const l = await api("GET", "/api/orgs", undefined, { token: u.token });
    expect(l.status).toBe(200);
    expect(l.body.items[0].role).toBe("owner");
    expect(l.body.next_cursor).toBeNull();
    const g = await api("GET", `/api/orgs/${r.body.org.id}`, undefined, { token: u.token });
    expect(g.status).toBe(200); expect(g.body.org.slug).toBe(sl);
  });
  it("401 without token everywhere", async () => {
    const u = await user(); const o = await mkOrg(u);
    for (const [m, p] of [["POST", "/api/orgs"], ["GET", "/api/orgs"], ["GET", `/api/orgs/${o.id}`], ["GET", `/api/orgs/${o.id}/members`], ["POST", `/api/orgs/${o.id}/members`], ["PATCH", `/api/orgs/${o.id}/members/${u.id}`], ["DELETE", `/api/orgs/${o.id}/members/${u.id}`]])
      expectError(await api(m, p, m === "GET" || m === "DELETE" ? undefined : {}), 401, "unauthenticated");
  });
  it("slug / name validation 400, slug_taken 409", async () => {
    const u = await user();
    for (const b of [{ slug: "ab" }, { slug: "A".repeat(5) }, { slug: "a".repeat(41) }, { slug: "a_b_c" }, { slug: "ab\u0000c" }, { slug: 5 }, { name: "" }, { name: "n".repeat(201) }, { name: 5 }, { name: "a\u0000b" }])
      expectError(await api("POST", "/api/orgs", { name: "n", slug: slug(), ...b }, { token: u.token }), 400, "validation_error");
    expect((await api("POST", "/api/orgs", { name: "n".repeat(200), slug: "a".repeat(40) .slice(0,3)+Math.random().toString(36).slice(2,30) }, { token: u.token })).status).toBe(201);
    const sl = slug();
    expect((await api("POST", "/api/orgs", { name: "n", slug: sl }, { token: u.token })).status).toBe(201);
    expectError(await api("POST", "/api/orgs", { name: "n", slug: sl }, { token: (await user()).token }), 409, "slug_taken");
    expectError(await api("POST", "/api/orgs", undefined, { token: u.token, raw: "{bad" }), 400, "validation_error");
  });
  it("parallel same slug: one 201, rest 409", async () => {
    const u = await user(); const sl = slug();
    const rs = await parallel(10, () => api("POST", "/api/orgs", { name: "n", slug: sl }, { token: u.token }));
    expect(rs.filter(r => r.status === 201).length).toBe(1);
    expect(rs.filter(r => r.status === 409).length).toBe(9);
  });
  it("non-member sees 404 on get/members, list excludes foreign orgs", async () => {
    const a = await user(), b = await user(); const o = await mkOrg(a);
    expectError(await api("GET", `/api/orgs/${o.id}`, undefined, { token: b.token }), 404, "not_found");
    expectError(await api("GET", `/api/orgs/${o.id}/members`, undefined, { token: b.token }), 404, "not_found");
    expectError(await api("POST", `/api/orgs/${o.id}/members`, { email: b.email, role: "owner" }, { token: b.token }), 404, "not_found");
    expectError(await api("DELETE", `/api/orgs/${o.id}/members/${a.id}`, undefined, { token: b.token }), 404, "not_found");
    expect((await api("GET", "/api/orgs", undefined, { token: b.token })).body.items.length).toBe(0);
  });
  it("pagination 400s on lists", async () => {
    const u = await user(); await mkOrg(u); await mkOrg(u);
    for (const q of ["limit=0", "limit=-1", "limit=abc", "limit=", "limit=1&limit=2", "cursor=garbage", "limit=1.5"])
      expectError(await api("GET", `/api/orgs?${q}`, undefined, { token: u.token }), 400, "validation_error");
    const p1 = await api("GET", "/api/orgs?limit=1", undefined, { token: u.token });
    expect(p1.body.items.length).toBe(1); expect(p1.body.next_cursor).toBeTruthy();
    const p2 = await api("GET", `/api/orgs?limit=1&cursor=${encodeURIComponent(p1.body.next_cursor)}`, undefined, { token: u.token });
    expect(p2.status).toBe(200); expect(p2.body.items[0].id).not.toBe(p1.body.items[0].id);
    const big = await api("GET", "/api/orgs?limit=1000", undefined, { token: u.token });
    expect(big.status).toBe(200);
    // cursor from another list scope
    const o = await mkOrg(u);
    expectError(await api("GET", `/api/orgs/${o.id}/members?cursor=${encodeURIComponent(p1.body.next_cursor)}`, undefined, { token: u.token }), 400, "validation_error");
  });
});

describe("members and roles", () => {
  it("add 201, list, already_member 409, unknown email 404, bad role 400", async () => {
    const a = await user(), b = await user(); const o = await mkOrg(a);
    const r = await addM(o.id, a, b.email.toUpperCase(), "staff");
    expect(r.status).toBe(201);
    expect(Object.keys(r.body).sort()).toEqual(["role", "user"]);
    expect(r.body.role).toBe("staff"); expect(r.body.user.id).toBe(b.id);
    expect(r.text).not.toMatch(/password|hash/i);
    expectError(await addM(o.id, a, b.email, "owner"), 409, "already_member");
    expectError(await addM(o.id, a, uniqueEmail("nobody"), "staff"), 404, "not_found");
    const c = await user();
    for (const role of ["admin", "", 5, null, undefined, "OWNER"]) expectError(await addM(o.id, a, c.email, role), 400, "validation_error");
    expectError(await api("POST", `/api/orgs/${o.id}/members`, { role: "staff" }, { token: a.token }), 400, "validation_error");
    expectError(await addM(o.id, a, "a\u0000@e.co", "staff"), 400, "validation_error");
    const l = await api("GET", `/api/orgs/${o.id}/members`, undefined, { token: b.token });
    expect(l.status).toBe(200); expect(l.body.items.length).toBe(2);
    expect(l.body.items.map((x: any) => x.role).sort()).toEqual(["owner", "staff"]);
  });
  it("staff: reads ok (200), owner actions 403", async () => {
    const a = await user(), s = await user(), t = await user(); const o = await mkOrg(a);
    await addM(o.id, a, s.email, "staff");
    expect((await api("GET", `/api/orgs/${o.id}`, undefined, { token: s.token })).status).toBe(200);
    expectError(await addM(o.id, s, t.email, "staff"), 403, "forbidden");
    expectError(await api("PATCH", `/api/orgs/${o.id}/members/${s.id}`, { role: "owner" }, { token: s.token }), 403, "forbidden");
    expectError(await api("DELETE", `/api/orgs/${o.id}/members/${a.id}`, undefined, { token: s.token }), 403, "forbidden");
  });
  it("check order: 404 before 403 before 400; 403 beats invalid body", async () => {
    const a = await user(), s = await user(), x = await user(); const o = await mkOrg(a);
    await addM(o.id, a, s.email, "staff");
    expectError(await api("POST", `/api/orgs/${o.id}/members`, { role: "bogus" }, { token: x.token }), 404, "not_found");
    expectError(await api("POST", `/api/orgs/${o.id}/members`, { role: "bogus" }, { token: s.token }), 403, "forbidden");
    expectError(await api("PATCH", `/api/orgs/${o.id}/members/${s.id}`, { role: "bogus" }, { token: s.token }), 403, "forbidden");
    expectError(await api("PATCH", `/api/orgs/${o.id}/members/${s.id}`, { role: "bogus" }, { token: a.token }), 400, "validation_error");
    expectError(await api("PATCH", `/api/orgs/${o.id}/members/${x.id}`, { role: "bogus" }, { token: a.token }), 404, "not_found");
    expectError(await api("PATCH", `/api/orgs/org_AAAAAAAAAAAAAAAAAAAAAA/members/${s.id}`, { role: "bogus" }, { token: a.token }), 404, "not_found");
    // sole owner demoting self with bad role: 400 before 409
    expectError(await api("PATCH", `/api/orgs/${o.id}/members/${a.id}`, { role: "bogus" }, { token: a.token }), 400, "validation_error");
    expectError(await api("PATCH", `/api/orgs/${o.id}/members/${a.id}`, { role: "staff" }, { token: a.token }), 409, "last_owner");
  });
  it("patch promote/demote, no-op same role 200, malformed ids 404", async () => {
    const a = await user(), s = await user(); const o = await mkOrg(a);
    await addM(o.id, a, s.email, "staff");
    const r = await api("PATCH", `/api/orgs/${o.id}/members/${s.id}`, { role: "owner" }, { token: a.token });
    expect(r.status).toBe(200); expect(r.body.role).toBe("owner");
    expect((await api("PATCH", `/api/orgs/${o.id}/members/${s.id}`, { role: "owner" }, { token: a.token })).status).toBe(200);
    expect((await api("PATCH", `/api/orgs/${o.id}/members/${a.id}`, { role: "staff" }, { token: s.token })).status).toBe(200);
    for (const id of ["a.b", "a".repeat(3000), "usr_AAAAAAAAAAAAAAAAAAAAAA"]) {
      expectError(await api("PATCH", `/api/orgs/${o.id}/members/${id}`, { role: "staff" }, { token: s.token }), 404, "not_found");
      expectError(await api("DELETE", `/api/orgs/${o.id}/members/${id}`, undefined, { token: s.token }), 404, "not_found");
    }
  });
  it("delete: 204, removed loses access (404), owner self-remove ok when another owner; last_owner 409", async () => {
    const a = await user(), s = await user(); const o = await mkOrg(a);
    await addM(o.id, a, s.email, "staff");
    expect((await api("DELETE", `/api/orgs/${o.id}/members/${s.id}`, undefined, { token: a.token })).status).toBe(204);
    expectError(await api("GET", `/api/orgs/${o.id}`, undefined, { token: s.token }), 404, "not_found");
    expectError(await api("DELETE", `/api/orgs/${o.id}/members/${s.id}`, undefined, { token: a.token }), 404, "not_found");
    expectError(await api("DELETE", `/api/orgs/${o.id}/members/${a.id}`, undefined, { token: a.token }), 409, "last_owner");
    await addM(o.id, a, s.email, "owner");
    expect((await api("DELETE", `/api/orgs/${o.id}/members/${a.id}`, undefined, { token: a.token })).status).toBe(204);
    expectError(await api("GET", `/api/orgs/${o.id}`, undefined, { token: a.token }), 404, "not_found");
  });
  it("RACE: two owners demote each other in parallel -> never 0 owners, no 5xx", async () => {
    for (let k = 0; k < 15; k++) {
      const a = await user(), b = await user(); const o = await mkOrg(a);
      await addM(o.id, a, b.email, "owner");
      const rs = await Promise.all([
        api("PATCH", `/api/orgs/${o.id}/members/${b.id}`, { role: "staff" }, { token: a.token }),
        api("PATCH", `/api/orgs/${o.id}/members/${a.id}`, { role: "staff" }, { token: b.token }),
      ]);
      for (const r of rs) expect([200, 403, 409]).toContain(r.status);
      const mem = await api("GET", `/api/orgs/${o.id}/members`, undefined, { token: a.token });
      const mem2 = mem.status === 200 ? mem : await api("GET", `/api/orgs/${o.id}/members`, undefined, { token: b.token });
      expect(mem2.body.items.filter((x: any) => x.role === "owner").length, `iter ${k} ${rs.map(r => r.status)}`).toBeGreaterThanOrEqual(1);
    }
  });
  it("RACE: owners remove each other / self in parallel -> never 0 owners", async () => {
    for (let k = 0; k < 15; k++) {
      const a = await user(), b = await user(); const o = await mkOrg(a);
      await addM(o.id, a, b.email, "owner");
      const rs = await Promise.all([
        api("DELETE", `/api/orgs/${o.id}/members/${b.id}`, undefined, { token: a.token }),
        api("DELETE", `/api/orgs/${o.id}/members/${a.id}`, undefined, { token: b.token }),
        api("DELETE", `/api/orgs/${o.id}/members/${a.id}`, undefined, { token: a.token }),
        api("PATCH", `/api/orgs/${o.id}/members/${b.id}`, { role: "staff" }, { token: a.token }),
      ]);
      for (const r of rs) expect(r.status, `iter ${k}`).toBeLessThan(500);
      let left = 0;
      for (const u of [a, b]) { const m = await api("GET", `/api/orgs/${o.id}/members`, undefined, { token: u.token }); if (m.status === 200) { left = m.body.items.filter((x: any) => x.role === "owner").length; break; } }
      expect(left, `iter ${k} ${rs.map(r => r.status)}`).toBeGreaterThanOrEqual(1);
    }
  });
  it("RACE: parallel duplicate add -> one 201, rest 409", async () => {
    const a = await user(), b = await user(); const o = await mkOrg(a);
    const rs = await parallel(8, () => addM(o.id, a, b.email, "staff"));
    expect(rs.filter(r => r.status === 201).length).toBe(1);
    expect(rs.filter(r => r.status === 409).length).toBe(7);
  });
});
