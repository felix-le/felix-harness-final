// J1 scaffold security attacks. Black box.
import { describe, it, expect, afterEach } from "vitest";
import net from "node:net";
import { API_URL, api } from "../helpers.ts";

const u = new URL(API_URL);
const LEAK = /SELECT|INSERT|\bpg\b|node_modules|\bat .*\(.*:\d+:\d+\)|stack|postgres|ECONN|fastify/i;
const raw = (data: string | Buffer, wait = 4000) => new Promise<string>((res) => {
  let out = ""; const s = net.connect(Number(u.port), u.hostname, () => s.write(data));
  s.on("data", (d) => (out += d)); s.on("error", () => {}); s.on("close", () => res(out));
  setTimeout(() => { s.destroy(); res(out); }, wait);
});
const shape = (r: any) => r.body?.error && typeof r.body.error.code === "string" && typeof r.body.error.message === "string";
afterEach(async () => { expect((await api("GET", "/api/health")).status).toBe(200); });

describe("scaffold attacks", () => {
  it("2MB body -> 413 shape, fast", async () => {
    const r = await api("POST", "/api/auth/register", undefined, { raw: JSON.stringify({ a: "x".repeat(2_000_000) }) });
    expect(r.status).toBe(413); expect(r.body?.error?.code).toBe("payload_too_large"); expect(r.ms).toBeLessThan(3000);
  });
  it("malformed JSON / bad content-type never 500 or leak", async () => {
    for (const [raw_, ct] of [["{bad", "application/json"], ["", "application/json"], ["x=1", "text/plain"], ["{}", "application/xml"], ["{}", "x".repeat(5000)], ["[[[[".repeat(50000), "application/json"]] as const) {
      const r = await api("POST", "/api/auth/login", undefined, { raw: raw_, contentType: ct });
      expect(r.status, `${ct}`).toBeLessThan(500); expect(r.text).not.toMatch(LEAK);
      if (r.status >= 400) expect(shape(r)).toBe(true);
    }
  });
  it("deep JSON", async () => {
    const r = await api("POST", "/api/auth/login", undefined, { raw: "[".repeat(5000) + "]".repeat(5000) });
    expect(r.status).toBeLessThan(500); expect(r.text).not.toMatch(LEAK);
  });
  it("__proto__ / constructor keys", async () => {
    const r = await api("POST", "/api/auth/login", undefined, { raw: '{"__proto__":{"x":1},"constructor":{"prototype":{"y":1}}}' });
    expect(r.status).toBeLessThan(500); expect(r.text).not.toMatch(LEAK);
  });
  it("path tricks -> 404 json, no leak, no 500", async () => {
    for (const p of ["/api/../etc/passwd", "/api/%2e%2e/%2e%2e/etc/passwd", "/api//health", "/api/health/", "/API/HEALTH", "/api/health%00", "/api/%", "/api/%zz", "/api/health;x=1", "/api/events/%00", "/api/events/" + "a".repeat(65000), "/api/events/'%20OR%201=1--", "/.env", "/api/events/..%2f..%2f", "/api/events/%ff%fe"]) {
      const r = await api("GET", p);
      expect(r.status, p.slice(0, 40)).toBeLessThan(500); expect(r.text).not.toMatch(LEAK);
      if (r.status >= 400) expect(shape(r), p.slice(0, 40)).toBe(true);
      expect(r.text).not.toMatch(/root:/);
    }
  });
  it("wrong method / TRACE / OPTIONS -> contract 404 shape", async () => {
    for (const m of ["DELETE", "PUT", "PATCH", "OPTIONS"]) {
      const r = await api(m, "/api/health"); expect(r.status).toBeLessThan(500); expect(r.text).not.toMatch(LEAK);
      if (r.status >= 400 && m !== "OPTIONS") expect(r.status, m).toBe(404);
    }
    const t = await raw(`TRACE /api/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    expect(t).not.toMatch(/^HTTP\/1.1 5/);
  });
  it("giant header (80KB) and 65KB header ok", async () => {
    const big = await raw(`GET /api/health HTTP/1.1\r\nHost: x\r\nX-A: ${"a".repeat(80000)}\r\nConnection: close\r\n\r\n`);
    expect(big).not.toMatch(/^HTTP\/1.1 500/); expect(big).not.toMatch(LEAK);
    const ok = await api("GET", "/api/health", undefined, { headers: { "x-a": "a".repeat(65000) } });
    expect(ok.status).toBe(200);
  });
  it("malformed HTTP / smuggling-ish requests do not kill server", async () => {
    await raw("GARBAGE\r\n\r\n", 1000);
    await raw("POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n", 1000);
    await raw("POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 99999999\r\n\r\n{", 1500);
    await raw("GET /api/health HTTP/1.1\r\nHost: x\r\nX: \u0000y\r\n\r\n", 1000);
  });
  it("headers: nosniff, no x-powered-by, no server version, no-store on JSON, errors too", async () => {
    for (const p of ["/api/health", "/nope", "/api/events/zzz"]) {
      const r = await api("GET", p);
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("x-powered-by")).toBeNull();
      expect(r.headers.get("server") ?? "").not.toMatch(/\d/);
      if ((r.headers.get("content-type") ?? "").includes("json")) expect(r.headers.get("cache-control")).toBe("no-store");
    }
  });
  it("hostile Authorization on public route ignored", async () => {
    for (const a of ["Bearer", "Bearer ", "Basic xx", "x".repeat(60000), "Bearer \u0000"]) {
      try { const r = await api("GET", "/api/health", undefined, { headers: { authorization: a } }); expect(r.status).toBe(200); } catch (e: any) { if (!/invalid|header/i.test(String(e))) throw e; }
    }
  });
  it("burst 300 requests no crash", async () => {
    const rs = await Promise.all(Array.from({ length: 300 }, () => api("GET", "/nope")));
    expect(rs.every((r) => r.status === 404)).toBe(true);
  });
  it("CORS: no wildcard credentialed reflection", async () => {
    const r = await api("GET", "/api/health", undefined, { headers: { origin: "https://evil.test" } });
    expect(r.headers.get("access-control-allow-credentials")).toBeNull();
  });
});
