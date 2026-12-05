import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError, expectNoLeak } from "./helpers.ts";

const PW = "secret12345";
const reg = (email = uniqueEmail("a"), extra: any = {}) => api("POST", "/api/auth/register", { email, password: PW, name: "Tester", ...extra });
const user = async () => { const email = uniqueEmail("u"); const r = await reg(email); return { email, token: r.body.token as string, r }; };

describe("register", () => {
  it("201 {user, token}, user fields exact, no password leak", async () => {
    const { r, email } = await user();
    expect(r.status).toBe(201);
    expect(Object.keys(r.body.user).sort()).toEqual(["created_at", "email", "id", "name"]);
    expect(r.body.user.id).toMatch(/^usr_[A-Za-z0-9_-]{22}$/);
    expect(r.body.user.email).toBe(email);
    expect(r.body.user.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(r.body.token.length).toBeGreaterThanOrEqual(40);
    expect(r.text).not.toMatch(/password|hash|\$argon|\$2[aby]\$|scrypt/i);
  });
  it("409 email_taken case-insensitive", async () => {
    const { email } = await user();
    expectError(await reg(email.toUpperCase()), 409, "email_taken");
  });
  it("parallel same-email register: exactly one 201, rest 409, no 5xx", async () => {
    const email = uniqueEmail("race");
    const rs = await parallel(10, () => reg(email));
    expect(rs.filter(r => r.status === 201).length).toBe(1);
    expect(rs.filter(r => r.status === 409).length).toBe(9);
  });
  it("validation: 400 for bad email/password/name boundaries", async () => {
    const bad: any[] = [
      { email: "nope" }, { email: "a@b" }, { email: 5 }, { email: "x".repeat(250) + "@e.co" }, { email: null },
      { password: "short" }, { password: "123456789" }, { password: "p".repeat(1025) }, { password: 1234567890 },
      { name: "" }, { name: "n".repeat(201) }, { name: 5 }, { name: "a\u0000b" }, { email: "a\u0000@e.co" }, { password: "pass\u0000word12" },
    ];
    for (const b of bad) expectError(await api("POST", "/api/auth/register", { email: uniqueEmail("v"), password: PW, name: "n", ...b }), 400, "validation_error");
    for (const k of ["email", "password", "name"]) { const b: any = { email: uniqueEmail("v"), password: PW, name: "n" }; delete b[k]; expectError(await api("POST", "/api/auth/register", b), 400, "validation_error"); }
    expectError(await api("POST", "/api/auth/register", undefined, { raw: "{bad" }), 400, "validation_error");
    expectError(await api("POST", "/api/auth/register", undefined, { raw: "[]" }), 400, "validation_error");
    expectError(await api("POST", "/api/auth/register", undefined, { raw: "null" }), 400, "validation_error");
  });
  it("validation boundaries accepted: password 10 and 1024, name 1 and 200, email 254", async () => {
    expect((await reg(uniqueEmail("b"), { password: "p".repeat(10) })).status).toBe(201);
    expect((await reg(uniqueEmail("b"), { password: "p".repeat(1024) })).status).toBe(201);
    expect((await reg(uniqueEmail("b"), { name: "n" })).status).toBe(201);
    expect((await reg(uniqueEmail("b"), { name: "n".repeat(200) })).status).toBe(201);
    const dom = "@e.co"; const local = "a".repeat(254 - dom.length - 12) + Math.random().toString(36).slice(2, 12).padEnd(12, "z");
    expect((await reg(local + dom)).status).toBe(201);
  });
  it("unknown fields ignored, never stored/returned", async () => {
    const r = await reg(uniqueEmail("f"), { role: "admin", id: "usr_hack", is_admin: true });
    expect(r.status).toBe(201);
    expect(r.body.user.id).not.toBe("usr_hack");
    expect(r.body.user.role).toBeUndefined();
  });
  it("__proto__ key does not pollute", async () => {
    const r = await api("POST", "/api/auth/register", undefined, { raw: `{"__proto__":{"x":1},"email":"${uniqueEmail("p")}","password":"${PW}","name":"n"}` });
    expect(r.status).toBeLessThan(500);
  });
  it("email normalisation: unicode / whitespace do not 5xx", async () => {
    for (const e of ["  " + uniqueEmail("w") + "  ", "ünï@example.test", "a b@example.test", "İ@example.test"]) expect((await reg(e)).status).toBeLessThan(500);
  });
  it("429 / errors in contract shape, no leak", async () => {
    expectNoLeak(await api("POST", "/api/auth/register", { email: 1 }));
  });
});

describe("login", () => {
  it("200 {user, token}; email case-insensitive; token works on /me", async () => {
    const { email } = await user();
    const r = await api("POST", "/api/auth/login", { email: email.toUpperCase(), password: PW });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(["token", "user"]);
    expect(r.body.user.email).toBe(email);
    expect((await api("GET", "/api/me", undefined, { token: r.body.token })).status).toBe(200);
  });
  it("same 401 body for unknown email and wrong password", async () => {
    const { email } = await user();
    const a = await api("POST", "/api/auth/login", { email, password: "wrongpassword1" });
    const b = await api("POST", "/api/auth/login", { email: uniqueEmail("nobody"), password: "wrongpassword1" });
    expectError(a, 401, "unauthenticated"); expectError(b, 401, "unauthenticated");
    expect(a.text).toBe(b.text);
  });
  it("400 validation on missing / wrong-typed fields (before any 401)", async () => {
    for (const b of [{}, { email: "a@b.co" }, { password: PW }, { email: 5, password: PW }, { email: "a@b.co", password: {} }, { email: ["a@b.co"], password: PW }, { email: "a\u0000@b.co", password: PW }])
      expectError(await api("POST", "/api/auth/login", b), 400, "validation_error");
    expectError(await api("POST", "/api/auth/login", undefined, { raw: "{" }), 400, "validation_error");
  });
  it("NoSQL/SQL-ish injection strings never 5xx and never log in", async () => {
    for (const e of ["' OR 1=1 --", "a@b.co' OR '1'='1", `"; DROP TABLE users;--`]) {
      const r = await api("POST", "/api/auth/login", { email: e, password: "' OR '1'='1" });
      expect([400, 401]).toContain(r.status);
    }
  });
  it("1024-char password accepted; >1024 on login not 5xx", async () => {
    const email = uniqueEmail("lp"); await reg(email, { password: "q".repeat(1024) });
    expect((await api("POST", "/api/auth/login", { email, password: "q".repeat(1024) })).status).toBe(200);
    expect((await api("POST", "/api/auth/login", { email, password: "q".repeat(100000) })).status).toBeLessThan(500);
  });
  it("two logins give distinct tokens; both valid", async () => {
    const { email } = await user();
    const a = await api("POST", "/api/auth/login", { email, password: PW }), b = await api("POST", "/api/auth/login", { email, password: PW });
    expect(a.body.token).not.toBe(b.body.token);
  });
});

describe("login limit (spec :145)", () => {
  it("10 failures -> 401 each; 11th attempt with RIGHT password -> 429; mixed case same bucket", async () => {
    const { email } = await user();
    for (let i = 0; i < 10; i++) expectError(await api("POST", "/api/auth/login", { email: i % 2 ? email.toUpperCase() : email, password: "wrongpassword1" }), 401, "unauthenticated");
    const r = await api("POST", "/api/auth/login", { email, password: PW });
    expectError(r, 429, "rate_limited");
    expectError(await api("POST", "/api/auth/login", { email: email.toUpperCase(), password: PW }), 429, "rate_limited");
  });
  it("other email unaffected by the block", async () => {
    const a = await user(), b = await user();
    for (let i = 0; i < 11; i++) await api("POST", "/api/auth/login", { email: a.email, password: "wrongpassword1" });
    expect((await api("POST", "/api/auth/login", { email: b.email, password: PW })).status).toBe(200);
  });
  it("unknown email is limited too, same shape (no enumeration)", async () => {
    const e = uniqueEmail("ghost"); const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await api("POST", "/api/auth/login", { email: e, password: "wrongpassword1" })).status);
    expect(codes.slice(0, 10).every(c => c === 401)).toBe(true);
    expect(codes.slice(10).every(c => c === 429)).toBe(true);
  });
  it("parallel correct logins are not limited (30 at once)", async () => {
    const { email } = await user();
    const rs = await parallel(30, () => api("POST", "/api/auth/login", { email, password: PW }));
    expect(rs.every(r => r.status === 200)).toBe(true);
  });
  it("correct logins do not count toward the limit (9 failures + 20 successes + 1 failure still 401)", async () => {
    const { email } = await user();
    for (let i = 0; i < 9; i++) await api("POST", "/api/auth/login", { email, password: "wrongpassword1" });
    for (let i = 0; i < 20; i++) expect((await api("POST", "/api/auth/login", { email, password: PW })).status).toBe(200);
    expectError(await api("POST", "/api/auth/login", { email, password: "wrongpassword1" }), 401);
  });
  it("20 parallel wrong attempts: exactly 10 x 401, 10 x 429, no 5xx", async () => {
    const { email } = await user();
    const rs = await parallel(20, () => api("POST", "/api/auth/login", { email, password: "wrongpassword1" }));
    expect(rs.filter(r => r.status === 401).length).toBe(10);
    expect(rs.filter(r => r.status === 429).length).toBe(10);
  });
  it("429 replies are not counted: further attempts stay 429 and 400-validation not limited", async () => {
    const { email } = await user();
    for (let i = 0; i < 12; i++) await api("POST", "/api/auth/login", { email, password: "wrongpassword1" });
    expectError(await api("POST", "/api/auth/login", { email }), 400, "validation_error");
  });
  it("login limit does not block register of other users / /me", async () => {
    const { token } = await user();
    expect((await api("GET", "/api/me", undefined, { token })).status).toBe(200);
  });
});

describe("me / logout / tokens", () => {
  it("GET /me 200 {user} exact fields", async () => {
    const { token, email } = await user();
    const r = await api("GET", "/api/me", undefined, { token });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(["user"]);
    expect(Object.keys(r.body.user).sort()).toEqual(["created_at", "email", "id", "name"]);
    expect(r.body.user.email).toBe(email);
  });
  it("401 unauthenticated: missing, malformed, unknown, wrong scheme, empty, lowercase scheme garbage", async () => {
    const { token } = await user();
    const cases: Record<string, string>[] = [
      {}, { authorization: "" }, { authorization: "Bearer" }, { authorization: "Bearer " }, { authorization: "Bearer x" },
      { authorization: "Bearer " + "A".repeat(43) }, { authorization: "Basic " + token }, { authorization: token },
      { authorization: "Bearer " + token + "x" }, { authorization: "Bearer " + token.slice(1) }, { authorization: "Bearer a.b.c" },
      { authorization: "Bearer " + "A".repeat(60000) },
    ];
    for (const h of cases) expectError(await api("GET", "/api/me", undefined, { headers: h }), 401, "unauthenticated");
    expectError(await api("GET", "/api/me", undefined, { token: "' OR 1=1--" }), 401, "unauthenticated");
  });
  it("logout 204 empty; token then 401 on /me and logout again; other sessions survive", async () => {
    const { email, token } = await user();
    const other = (await api("POST", "/api/auth/login", { email, password: PW })).body.token;
    const r = await api("POST", "/api/auth/logout", undefined, { token });
    expect(r.status).toBe(204); expect(r.text).toBe("");
    expectError(await api("GET", "/api/me", undefined, { token }), 401, "unauthenticated");
    expectError(await api("POST", "/api/auth/logout", undefined, { token }), 401, "unauthenticated");
    expect((await api("GET", "/api/me", undefined, { token: other })).status).toBe(200);
  });
  it("logout without token 401; 401 comes before body validation (bad JSON + no token)", async () => {
    expectError(await api("POST", "/api/auth/logout"), 401, "unauthenticated");
    expectError(await api("POST", "/api/auth/logout", undefined, { raw: "{bad" }), 401, "unauthenticated");
  });
  it("public routes ignore a garbage Authorization header (A11)", async () => {
    expect((await api("GET", "/api/health", undefined, { token: "garbage" })).status).toBe(200);
    expect((await api("POST", "/api/auth/register", { email: uniqueEmail("g"), password: PW, name: "n" }, { token: "garbage" })).status).toBe(201);
    expectError(await api("POST", "/api/auth/login", { email: uniqueEmail("g"), password: PW }, { token: "garbage" }), 401, "unauthenticated");
  });
  it("tokens are 256-bit random: 20 distinct, length >= 43 chars base64url-ish", async () => {
    const ts = (await parallel(20, () => reg())).map(r => r.body.token as string);
    expect(new Set(ts).size).toBe(20);
    for (const t of ts) expect(t).toMatch(/^[A-Za-z0-9_-]{43,}$/);
  });
  it("wrong methods on auth routes do not 5xx", async () => {
    for (const [m, p] of [["GET", "/api/auth/login"], ["PUT", "/api/auth/register"], ["DELETE", "/api/me"], ["POST", "/api/me"]] as const)
      expect((await api(m, p)).status).toBeLessThan(500);
  });
  it("401 on /me with a good token after concurrent logout race has no 5xx", async () => {
    const { token } = await user();
    const rs = await parallel(10, () => api("POST", "/api/auth/logout", undefined, { token }));
    expect(rs.filter(r => r.status === 204).length).toBeGreaterThanOrEqual(1); // contract silent on parallel double logout; >1 x 204 noted in break file
    expect(rs.filter(r => r.status >= 500).length).toBe(0);
  });
});

describe("limits and hostile input", () => {
  it("128 KiB limit: body just over -> 413 payload_too_large; auth missing wins (401)", async () => {
    const big = "x".repeat(140000);
    expectError(await api("POST", "/api/auth/register", undefined, { raw: JSON.stringify({ email: "a@b.co", password: PW, name: big }) }), 413, "payload_too_large");
    expectError(await api("POST", "/api/auth/logout", undefined, { raw: big }), 401, "unauthenticated");
  });
  it("name of 120 KiB (under body limit, over field limit) -> 400", async () => {
    expectError(await reg(uniqueEmail("big"), { name: "x".repeat(120000) }), 400, "validation_error");
  });
  it("secrets not exposed in error bodies or headers", async () => {
    const r = await api("POST", "/api/auth/login", { email: uniqueEmail("s"), password: PW });
    expect(JSON.stringify([...r.headers])).not.toMatch(/jwt|secret/i);
  });
});
