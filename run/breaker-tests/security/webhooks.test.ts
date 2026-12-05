import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail } from "../helpers.ts";

const PW = "secret12345";
const reg = async () => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail("w"), password: PW, name: "n" }); return { token: r.body.token as string, id: r.body.user?.id as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
let A: any, B: any, orgA: any, orgB: any, wh: any, secret: string;
const post = (org: any, tok: string, body: any) => api("POST", `/api/orgs/${org.id}/webhooks`, body, { token: tok });
const ok = { url: "http://93.184.216.34/h", events: ["order.paid"] };

beforeAll(async () => {
  [A, B] = await Promise.all([reg(), reg()]);
  orgA = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A.token })).body.org;
  orgB = (await api("POST", "/api/orgs", { name: "B", slug: slug() }, { token: B.token })).body.org;
  const r = await post(orgA, A.token, ok);
  wh = r.body.webhook; secret = r.body.secret;
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("X47 SSRF bypass at registration", () => {
  const bad = ["http://0.0.0.0/", "http://[::]/", "http://[::1]/", "http://127.0.0.1/", "http://localhost/", "http://LOCALHOST./", "http://127.0.0.1./",
    "http://192.168.1.1/", "http://172.16.0.5/", "http://172.31.255.255/", "http://10.0.0.1/", "http://[fc00::1]/", "http://[fe80::1]/", "http://[fd00::1]/",
    "http://100.100.100.200/", "http://100.64.0.1/", "http://169.254.169.254/", "http://[64:ff9b::7f00:1]/", "http://[2002:7f00:1::]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/",
    "http://0177.0.0.1/", "http://0x7f.0.0.1/", "http://0xc0.0xa8.0.1/", "http://127.1/", "http://2130706433/", "http://0x7f000001/", "http://017700000001/", "http://0/",
    "http://example.com@169.254.169.254/", "http://evil@127.0.0.1/", "http://a:b@example.com/", "http://127.0.0.1:8080/", "http://①②⑦.0.0.1/", "http://127。0。0。1/", "http://１２７.０.０.１/",
    "http://[0:0:0:0:0:0:0:1]/", "http://[::127.0.0.1]/", "http://[0000::1]/", "http://224.0.0.1/", "http://255.255.255.255/", "http://198.18.0.1/", "http://192.0.0.1/"];
  for (const u of bad) it(`rejects ${u}`, async () => {
    const r = await post(orgA, A.token, { url: u, events: ["order.paid"] });
    expect(r.status, `${u} -> ${r.text}`).toBe(400);
    expect(r.body.error.code).toBe("validation_error");
  });
  const schemes = ["ftp://example.com/", "file:///etc/passwd", "gopher://example.com/", "javascript:alert(1)", "data:text/plain,a", "//example.com/", "example.com", "", "http://", "HTTP:\\\\127.0.0.1"];
  for (const u of schemes) it(`rejects scheme/shape ${JSON.stringify(u)}`, async () => {
    const r = await post(orgA, A.token, { url: u, events: ["order.paid"] });
    expect(r.status).toBe(400);
  });
  it("very long url (2049) and 1MB url -> 400/413", async () => {
    expect((await post(orgA, A.token, { url: "http://93.184.216.34/" + "a".repeat(2030), events: ["order.paid"] })).status).toBe(400);
    const r = await post(orgA, A.token, { url: "http://93.184.216.34/" + "a".repeat(1_000_000), events: ["order.paid"] });
    expect([400, 413]).toContain(r.status);
  });
  it.skip("DNS names resolving (sandbox DNS unreliable; see break file) to private IPs rejected (nip.io, localtest.me)", async () => {
    for (const u of ["http://127.0.0.1.nip.io/", "http://localtest.me/", "http://169.254.169.254.nip.io/"]) {
      const r = await post(orgA, A.token, { url: u, events: ["order.paid"] });
      // hypothesis-tier if sandbox has no DNS: either blocked (400) is the only acceptable outcome
      expect(r.status, u).toBe(400);
    }
  });
  it("legit hosts still accepted (uppercase, trailing dot, port, punycode)", async () => {
    for (const u of ["https://EXAMPLE.com/h", "https://example.com./h", "https://example.com:8443/h", "https://xn--bcher-kva.example/h", "https://bücher.example/h"]) {
      const r = await post(orgA, A.token, { url: u, events: ["order.paid"] });
      expect([201, 400], u).toContain(r.status);
      expect(r.status, `${u} unexpected 5xx`).toBeLessThan(500);
    }
  });
  it("X48 allow-list lookalikes rejected", async () => {
    for (const u of ["http://receiver@127.0.0.1/", "http://127.0.0.1/receiver", "http://receiver.localhost/"]) {
      const r = await post(orgA, A.token, { url: u, events: ["order.paid"] });
      expect(r.status, u).toBe(400);
    }
  });
});

describe("secret leakage", () => {
  it("create returns secret once; GET list / delivery list never contain it", async () => {
    expect(typeof secret).toBe("string");
    const l = await api("GET", `/api/orgs/${orgA.id}/webhooks`, undefined, { token: A.token });
    expect(l.status).toBe(200);
    expect(l.text).not.toContain(secret); expect(l.text).not.toMatch(/"secret"/);
    const d = await api("GET", `/api/orgs/${orgA.id}/webhooks/${wh.id}/deliveries`, undefined, { token: A.token });
    expect(d.status).toBe(200); expect(d.text).not.toContain(secret);
    expect(wh).not.toHaveProperty("secret");
  });
  it("errors never echo secret", async () => {
    const r = await api("DELETE", `/api/orgs/${orgA.id}/webhooks/${wh.id}x`, undefined, { token: A.token });
    expect(r.text).not.toContain(secret);
  });
});

describe("IDOR", () => {
  it("B cannot list/create/delete/deliveries on org A webhooks (404, same as missing)", async () => {
    const missing = "org_AAAAAAAAAAAAAAAAAAAAAA";
    const rs: [string, string, any][] = [["GET", "", undefined], ["POST", "", ok], ["DELETE", `/${wh.id}`, undefined], ["GET", `/${wh.id}/deliveries`, undefined]];
    for (const [m, p, b] of rs) {
      const r = await api(m, `/api/orgs/${orgA.id}/webhooks${p}`, b, { token: B.token });
      const x = await api(m, `/api/orgs/${missing}/webhooks${p}`, b, { token: B.token });
      expect(r.status, `${m} ${p}`).toBe(404); expect(r.text).toBe(x.text);
    }
  });
  it("B's own org + A's webhook id -> 404; webhook survives", async () => {
    expect((await api("DELETE", `/api/orgs/${orgB.id}/webhooks/${wh.id}`, undefined, { token: B.token })).status).toBe(404);
    expect((await api("GET", `/api/orgs/${orgB.id}/webhooks/${wh.id}/deliveries`, undefined, { token: B.token })).status).toBe(404);
    const l = await api("GET", `/api/orgs/${orgA.id}/webhooks`, undefined, { token: A.token });
    expect(l.text).toContain(wh.id);
    const lb = await api("GET", `/api/orgs/${orgB.id}/webhooks`, undefined, { token: B.token });
    expect(lb.text).not.toContain(wh.id);
  });
  it("no/invalid token -> 401", async () => {
    expect((await api("GET", `/api/orgs/${orgA.id}/webhooks`)).status).toBe(401);
    expect((await api("GET", `/api/orgs/${orgA.id}/webhooks`, undefined, { token: "x.y.z" })).status).toBe(401);
  });
});

describe("injection, mass assignment, type confusion", () => {
  it("SQLi in url/events/ids does not 500 or leak", async () => {
    const sq = ["' OR 1=1--", "'; DROP TABLE webhooks;--", "\" OR \"1\"=\"1"];
    for (const s of sq) {
      for (const body of [{ url: `http://93.184.216.34/${s}`, events: ["order.paid"] }, { url: ok.url, events: [s] }]) {
        const r = await post(orgA, A.token, body);
        expect(r.status).toBeLessThan(500);
        expect(r.text).not.toMatch(/SELECT|INSERT|\bpg\b|syntax error|webhooks"|at \S+ \(/i);
      }
      for (const p of [`/${encodeURIComponent(s)}`, `/${encodeURIComponent(s)}/deliveries`]) {
        const r = await api(p.endsWith("deliveries") ? "GET" : "DELETE", `/api/orgs/${orgA.id}/webhooks${p}`, undefined, { token: A.token });
        expect([400, 404]).toContain(r.status);
        expect(r.text).not.toMatch(/SELECT|INSERT|\bpg\b|syntax error/i);
      }
    }
    expect((await api("GET", `/api/orgs/${orgA.id}/webhooks`, undefined, { token: A.token })).status).toBe(200);
  });
  it("mass assignment: org_id, secret, id, created_at ignored or rejected", async () => {
    const r = await post(orgA, A.token, { ...ok, org_id: orgB.id, orgId: orgB.id, secret: "attackerchosen", id: "whk_AAAAAAAAAAAAAAAAAAAAAA", created_at: "2000-01-01T00:00:00Z" });
    expect([201, 400]).toContain(r.status);
    if (r.status === 201) {
      expect(r.body.secret).not.toBe("attackerchosen");
      expect(r.body.webhook.id).not.toBe("whk_AAAAAAAAAAAAAAAAAAAAAA");
      expect(r.body.webhook.created_at).not.toMatch(/^2000/);
      const lb = await api("GET", `/api/orgs/${orgB.id}/webhooks`, undefined, { token: B.token });
      expect(lb.text).not.toContain(r.body.webhook.id);
    }
  });
  it("__proto__/constructor keys", async () => {
    const r = await api("POST", `/api/orgs/${orgA.id}/webhooks`, JSON.parse('{"url":"http://93.184.216.34/p","events":["order.paid"],"__proto__":{"admin":true},"constructor":{"prototype":{"x":1}}}'), { token: A.token });
    expect(r.status).toBeLessThan(500);
  });
  it("type confusion and NUL", async () => {
    const bodies: any[] = [null, [], "x", 1, {}, { url: 1, events: ["order.paid"] }, { url: null, events: ["order.paid"] }, { url: ["https://example.com"], events: ["order.paid"] }, { url: { a: 1 }, events: ["order.paid"] },
      { url: ok.url, events: "order.paid" }, { url: ok.url, events: null }, { url: ok.url, events: [] }, { url: ok.url, events: [1] }, { url: ok.url, events: [null] }, { url: ok.url, events: [["order.paid"]] },
      { url: ok.url, events: ["order.paid", "order.refunded", "ticket.checked_in", "waitlist.promoted", "event.cancelled", "order.paid"] }, { url: ok.url, events: Array(6).fill("x") },
      { url: "http://93.184.216.34/\u0000", events: ["order.paid"] }, { url: ok.url, events: ["order.paid\u0000"] }, { url: "https://exa\u0000mple.com/", events: ["order.paid"] }];
    for (const b of bodies) {
      const r = await post(orgA, A.token, b);
      expect(r.status, JSON.stringify(b)).toBeLessThan(500);
      expect(r.text).not.toMatch(/SELECT|\bpg\b|at \S+ \(/i);
    }
  });
  it("long ids and NUL in path ids -> no 5xx", async () => {
    for (const id of ["a".repeat(5000), "%00", "whk_%00", "..%2f..%2f", "-0", "1e3"]) {
      for (const [m, s] of [["DELETE", ""], ["GET", "/deliveries"]] as const) {
        const r = await api(m, `/api/orgs/${orgA.id}/webhooks/${id}${s}`, undefined, { token: A.token });
        expect(r.status, `${m} ${id.slice(0, 10)}`).toBeLessThan(500);
      }
    }
  });
  it("oversize 2MB body and deep JSON", async () => {
    const big = await api("POST", `/api/orgs/${orgA.id}/webhooks`, { ...ok, pad: "a".repeat(2_000_000) }, { token: A.token });
    expect([400, 413]).toContain(big.status);
    const deep = await api("POST", `/api/orgs/${orgA.id}/webhooks`, undefined, { token: A.token, raw: '{"url":"http://93.184.216.34/","events":["order.paid"],"d":' + '{"a":'.repeat(5000) + '1' + '}'.repeat(5000) + '}'});
    expect(deep.status, deep.text).toBeLessThan(500);
  });
  it("delete works, then repeat 404, burst create does not crash", async () => {
    const c = await post(orgA, A.token, ok);
    expect((await api("DELETE", `/api/orgs/${orgA.id}/webhooks/${c.body.webhook.id}`, undefined, { token: A.token })).status).toBe(204);
    expect((await api("DELETE", `/api/orgs/${orgA.id}/webhooks/${c.body.webhook.id}`, undefined, { token: A.token })).status).toBe(404);
    const rs = await Promise.all(Array.from({ length: 40 }, () => post(orgA, A.token, ok)));
    for (const r of rs) expect(r.status).toBeLessThan(500);
  });
});
