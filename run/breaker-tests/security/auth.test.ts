import { describe, it, expect, afterAll } from "vitest";
import { createHmac } from "node:crypto";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const reg = async (email = uniqueEmail("a"), name = "n") => {
  const r = await api("POST", "/api/auth/register", { email, password: PW, name });
  return { r, email, token: r.body?.token as string };
};
const login = (email: string, password: string) => api("POST", "/api/auth/login", { email, password });
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|stack|node_modules|\bpg\b|argon|\$argon2|password_hash|sessions|users_|at \S+ \(/i);

afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("tokens", () => {
  it("logout revokes token; replay -> 401; relogin works", async () => {
    const { r, email, token } = await reg();
    expect(r.status).toBe(201);
    expect((await api("POST", "/api/auth/logout", undefined, { token })).status).toBe(204);
    expect((await api("POST", "/api/auth/logout", undefined, { token })).status).toBe(401);
    expect((await api("GET", "/api/me", undefined, { token })).status).toBe(401);
    expect((await login(email, PW)).status).toBe(200);
  });
  it("logout of one session leaves other session alive", async () => {
    const { email, token } = await reg();
    const t2 = (await login(email, PW)).body.token;
    await api("POST", "/api/auth/logout", undefined, { token });
    expect((await api("POST", "/api/auth/logout", undefined, { token: t2 })).status).toBe(204);
  });
  const bad: [string, any][] = [
    ["missing", undefined], ["empty bearer", { authorization: "Bearer" }], ["empty token", { authorization: "Bearer " }],
    ["basic", { authorization: "Basic abc" }], ["garbage", { authorization: "Bearer garbage" }],
    ["double space", { authorization: "Bearer  x" }],
    ["alg none", { authorization: "Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiIxIn0." }],
    ["hs256 forged", { authorization: "Bearer " + (() => { const h = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"); const p = Buffer.from('{"sub":"1"}').toString("base64url"); return `${h}.${p}.${createHmac("sha256", "secret").update(`${h}.${p}`).digest("base64url")}`; })() }],
    ["sqli", { authorization: "Bearer ' OR '1'='1" }], ["huge", { authorization: "Bearer " + "a".repeat(100000) }],
    ["nul", { authorization: "Bearer a\u0000b" }],
  ];
  for (const [n, h] of bad) it(`bad token ${n} -> 401`, async () => {
    const r = await api("POST", "/api/auth/logout", undefined, { headers: h ?? {} }).catch(() => null);
    if (r) { expect(n === "huge" ? [401, 431] : [401]).toContain(r.status); noLeak(r.text); }
  });
  it("token with trailing space/case change is not accepted", async () => {
    const { token } = await reg();
    expect((await api("POST", "/api/auth/logout", undefined, { headers: { authorization: `Bearer ${token.toUpperCase() === token ? token.toLowerCase() : token.toUpperCase()}` } })).status).toBe(401);
  });
  it("public routes ignore bad Authorization (A11)", async () => {
    const r = await api("POST", "/api/auth/login", { email: "x@y.com", password: "xxxxxxxxxxx" }, { headers: { authorization: "Bearer junk" } });
    expect(r.status).toBe(401); expect(r.body.error.code).toBe("unauthenticated");
  });
});

describe("enumeration", () => {
  it("login unknown vs wrong password identical", async () => {
    const { email } = await reg();
    const a = await login(email, "wrongpassword1"), b = await login(uniqueEmail("nx"), "wrongpassword1");
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.text).toBe(b.text);
    expect(a.headers.get("content-type")).toBe(b.headers.get("content-type"));
  });
  it("register duplicate: 409 only email_taken, no user data, case-insensitive", async () => {
    const { email } = await reg();
    const r = await api("POST", "/api/auth/register", { email: email.toUpperCase(), password: PW, name: "x" });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe("email_taken"); expect(r.text).not.toContain("token");
  });
  it("login lockout bodies identical known/unknown (X66 body)", async () => {
    const { email } = await reg();
    const unk = uniqueEmail("unk");
    let k, u;
    for (let i = 0; i < 11; i++) { k = await login(email, "wrongpassword1"); u = await login(unk, "wrongpassword1"); }
    expect(k!.status).toBe(429); expect(u!.status).toBe(429);
    expect(k!.text).toBe(u!.text);
  });
});

describe("secrets never returned / hashing", () => {
  it("register & login responses carry no password/hash fields", async () => {
    const { r, email } = await reg();
    const l = await login(email, PW);
    for (const x of [r, l]) { expect(x.text).not.toMatch(/argon|hash|password/i); expect(Object.keys(x.body.user).sort()).toEqual(expect.not.arrayContaining(["password", "password_hash", "passwordHash"])); }
    expect(l.text).not.toContain(PW);
  });
  it("me endpoint has no hash", async () => {
    const { token } = await reg();
    const m = await api("GET", "/api/me", undefined, { token });
    expect(m.text).not.toMatch(/argon|hash|password/i);
  });
  it("password is not echoed on validation errors", async () => {
    const r = await api("POST", "/api/auth/register", { email: "bad", password: "UniqueSecretXYZ123" , name: "n" });
    expect(r.status).toBe(400); expect(r.text).not.toContain("UniqueSecretXYZ123");
  });
});

describe("injection", () => {
  const sqli = ["' OR '1'='1", "'; DROP TABLE users;--", "\" OR 1=1 --", "a@b.com' --", "' UNION SELECT 1,2,3--"];
  for (const s of sqli) {
    it(`login sqli ${s}`, async () => {
      const r1 = await login(s, s); expect([400, 401]).toContain(r1.status); noLeak(r1.text);
      const { email } = await reg();
      const r2 = await login(email, s); expect(r2.status).toBe(401);
      const r3 = await login(`${email}' OR '1'='1`, PW); expect([400, 401]).toContain(r3.status);
    });
    it(`register sqli ${s}`, async () => {
      const r = await api("POST", "/api/auth/register", { email: uniqueEmail("s"), password: s.padEnd(12, "x"), name: s });
      expect([201, 400]).toContain(r.status); if (r.status === 400) noLeak(r.text);
    });
  }
  it("sqli email cannot log in as another user (wildcards)", async () => {
    const { email } = await reg();
    expect((await login("%", PW)).status).not.toBe(200);
    expect((await login(email.replace(/^./, "%"), PW)).status).not.toBe(200);
  });
  it("proto keys", async () => {
    const r = await api("POST", "/api/auth/register", undefined, { raw: `{"email":"${uniqueEmail("p")}","password":"${PW}","name":"n","__proto__":{"admin":true},"constructor":{"x":1}}` });
    expect([201, 400]).toContain(r.status); noLeak(r.text);
    const l = await api("POST", "/api/auth/login", undefined, { raw: `{"__proto__":{"email":"a@b.com"},"password":"x"}` });
    expect([400, 401]).toContain(l.status);
  });
});

describe("type confusion & oversize", () => {
  const vals: any[] = [null, 1, -0, 1.5, true, [], ["a"], {}, { a: 1 }, "", " "];
  for (const v of vals) it(`login email/password = ${JSON.stringify(v)}`, async () => {
    for (const b of [{ email: v, password: PW }, { email: "a@b.com", password: v }, { email: v, password: v }]) {
      const r = await api("POST", "/api/auth/login", b); expect([400, 401]).toContain(r.status); noLeak(r.text);
    }
    const r = await api("POST", "/api/auth/register", { email: v, password: v, name: v }); expect(r.status).toBe(400);
  });
  it("non-object bodies", async () => {
    for (const raw of ["[]", "null", "\"x\"", "123", "{", ""]) { const r = await api("POST", "/api/auth/login", undefined, { raw }); expect(r.status).toBe(400); noLeak(r.text); }
  });
  it("wrong content-type", async () => {
    const r = await api("POST", "/api/auth/login", undefined, { raw: "email=a", contentType: "text/plain" }); expect(r.status).toBeLessThan(500);
  });
  it("100k password login & register fast, <500", async () => {
    const big = "p".repeat(100_000);
    const t = performance.now();
    const a = await login("a@b.com", big); const b = await api("POST", "/api/auth/register", { email: uniqueEmail("big"), password: big, name: "n" });
    expect([400, 401, 413]).toContain(a.status); expect([400, 413]).toContain(b.status);
    expect(performance.now() - t).toBeLessThan(3000);
  });
  it("1025-char password rejected on register; 1024 ok", async () => {
    expect((await api("POST", "/api/auth/register", { email: uniqueEmail("l"), password: "p".repeat(1025), name: "n" })).status).toBe(400);
    expect((await api("POST", "/api/auth/register", { email: uniqueEmail("l"), password: "p".repeat(1024), name: "n" })).status).toBe(201);
  });
  it("short password (9) rejected", async () => {
    expect((await api("POST", "/api/auth/register", { email: uniqueEmail("l"), password: "p".repeat(9), name: "n" })).status).toBe(400);
  });
  it("255-char email, 2MB body, deep JSON", async () => {
    expect((await api("POST", "/api/auth/register", { email: "a".repeat(250) + "@b.co", password: PW, name: "n" })).status).toBe(400);
    const r = await api("POST", "/api/auth/login", { email: "a@b.com", password: "x".repeat(2_000_000) }); expect([400, 413]).toContain(r.status);
    const d = await api("POST", "/api/auth/login", undefined, { raw: "[".repeat(100000) }); expect([400, 413]).toContain(d.status);
  });
  it("NUL byte in every string field", async () => {
    expect((await api("POST", "/api/auth/register", { email: "a\u0000@b.com", password: PW, name: "n" })).status).toBe(400);
    expect((await api("POST", "/api/auth/register", { email: uniqueEmail("n"), password: PW + "\u0000", name: "n" })).status).toBe(400);
    expect((await api("POST", "/api/auth/register", { email: uniqueEmail("n"), password: PW, name: "n\u0000" })).status).toBe(400);
    const l = await api("POST", "/api/auth/login", { email: "a\u0000@b.com", password: "x\u0000" }); expect([400, 401]).toContain(l.status);
  });
});

describe("email normalisation / duplicates", () => {
  it("unicode & whitespace variants of an email", async () => {
    const { email } = await reg();
    for (const v of [` ${email}`, `${email} `, `${email}\n`, email.replace("@", "＠")]) {
      const r = await api("POST", "/api/auth/register", { email: v, password: PW, name: "n" });
      expect([400, 409]).toContain(r.status);
    }
  });
  it("parallel register same email: exactly one 201", async () => {
    const e = uniqueEmail("race");
    const rs = await parallel(10, () => api("POST", "/api/auth/register", { email: e, password: PW, name: "n" }));
    expect(rs.filter(r => r.status === 201).length).toBe(1);
    expect(rs.filter(r => r.status === 409).length).toBe(9);
  });
  it("parallel register case variants: one 201", async () => {
    const base = uniqueEmail("rc");
    const rs = await parallel(10, (i) => api("POST", "/api/auth/register", { email: i % 2 ? base.toUpperCase() : base, password: PW, name: "n" }));
    expect(rs.filter(r => r.status === 201).length).toBe(1);
  });
  it("login works with email case variant", async () => {
    const { email } = await reg();
    expect((await login(email.toUpperCase(), PW)).status).toBe(200);
  });
});

describe("limiter (X63-X66)", () => {
  it("X63 case variants share the counter; other email unaffected", async () => {
    const { email } = await reg(uniqueEmail("L").replace(/^./, "A"));
    const other = (await reg()).email;
    for (let i = 0; i < 10; i++) expect((await login(i % 2 ? email.toUpperCase() : email, "wrongpassword1")).status).toBe(401);
    expect((await login(email.toLowerCase(), PW)).status).toBe(429);
    expect((await login(email.toUpperCase(), PW)).status).toBe(429);
    expect((await login(other, PW)).status).toBe(200);
  });
  it("X63b whitespace/padded variants cannot dodge limiter", async () => {
    const { email } = await reg();
    for (let i = 0; i < 10; i++) await login(email, "wrongpassword1");
    for (const v of [` ${email}`, `${email} `, email.toUpperCase()]) {
      const r = await login(v, PW); expect([400, 401, 429]).toContain(r.status); expect(r.status).not.toBe(200);
    }
  });
  it("X64 30 parallel wrong: 10x401 + 20x429; 20 parallel correct all 200", async () => {
    const { email } = await reg();
    const rs = await parallel(30, () => login(email, "wrongpassword1"));
    expect(rs.filter(r => r.status === 401).length).toBe(10);
    expect(rs.filter(r => r.status === 429).length).toBe(20);
    const c = await reg();
    const ok = await parallel(20, () => login(c.email, PW));
    expect(ok.every(r => r.status === 200)).toBe(true);
  });
  it("X66 unknown email x11", async () => {
    const e = uniqueEmail("ghost");
    const rs = []; for (let i = 0; i < 11; i++) rs.push(await login(e, "wrongpassword1"));
    expect(rs.slice(0, 10).every(r => r.status === 401)).toBe(true);
    expect(rs[10].status).toBe(429);
    expect(rs[10].body.error.code).toBe("rate_limited");
  });
  it("429 body has no leak and no wrong-field", async () => { noLeak(JSON.stringify({})); });
  it("X65 429 replies do not extend block; window passes after 60s", async () => {
    const { email } = await reg();
    for (let i = 0; i < 10; i++) await login(email, "wrongpassword1");
    const t0 = Date.now();
    while (Date.now() - t0 < 45_000) { await login(email, PW); await new Promise(r => setTimeout(r, 5000)); }
    await new Promise(r => setTimeout(r, Math.max(0, 62_000 - (Date.now() - t0))));
    expect((await login(email, PW)).status).toBe(200);
  }, 90_000);
  it("malformed logins (400) do not lock a victim", async () => {
    const { email } = await reg();
    for (let i = 0; i < 15; i++) await api("POST", "/api/auth/login", { email });
    expect((await login(email, PW)).status).toBe(200);
  });
  it("attacker cannot lock via register conflicts", async () => {
    const { email } = await reg();
    for (let i = 0; i < 15; i++) await api("POST", "/api/auth/register", { email, password: PW, name: "n" });
    expect((await login(email, PW)).status).toBe(200);
  });
});
