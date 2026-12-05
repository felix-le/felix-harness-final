import { describe, it, expect } from "vitest";
import { api, uniqueEmail, expectError, parallel } from "./helpers.ts";

const PW = "secret12345";
const slug = () => "w-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("w"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const mkOrg = async (u: { token: string }) => (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
const EVENTS = ["order.paid", "order.refunded", "ticket.checked_in", "waitlist.promoted", "event.cancelled"];
const setup = async () => {
  const owner = await user(), staff = await user(), other = await user();
  const org = await mkOrg(owner);
  await api("POST", `/api/orgs/${org.id}/members`, { email: staff.email, role: "staff" }, { token: owner.token });
  return { owner, staff, other, org, base: `/api/orgs/${org.id}/webhooks` };
};
// NOTE: example.com resolves to 127.0.0.1 inside some sandboxes, so accepted URLs use an unresolvable .invalid host (D37: unresolvable accepted).
const GOOD = "https://hooks.nx-zz.invalid/hook";

describe("webhook registry", () => {
  it("create 201 with secret, list/delete/deliveries, fields exact", async () => {
    const s = await setup();
    const r = await api("POST", s.base, { url: GOOD, events: ["order.paid", "order.paid", "event.cancelled"] }, { token: s.owner.token });
    expect(r.status).toBe(201);
    expect(Object.keys(r.body.webhook).sort()).toEqual(["created_at", "events", "id", "url"]);
    expect(typeof r.body.secret).toBe("string"); expect(r.body.secret.length).toBeGreaterThanOrEqual(16);
    expect(r.body.webhook.events.slice().sort()).toEqual(["event.cancelled", "order.paid"]);
    const l = await api("GET", s.base, undefined, { token: s.owner.token });
    expect(l.status).toBe(200); expect(l.body.items.length).toBe(1);
    expect(JSON.stringify(l.body)).not.toContain(r.body.secret);
    expect("secret" in l.body.items[0]).toBe(false);
    const d = await api("GET", `${s.base}/${r.body.webhook.id}/deliveries`, undefined, { token: s.owner.token });
    expect(d.status).toBe(200); expect(d.body.items).toEqual([]);
    expect((await api("DELETE", `${s.base}/${r.body.webhook.id}`, undefined, { token: s.owner.token })).status).toBe(204);
    expectError(await api("DELETE", `${s.base}/${r.body.webhook.id}`, undefined, { token: s.owner.token }), 404, "not_found");
    expect((await api("GET", s.base, undefined, { token: s.owner.token })).body.items.length).toBe(0);
  });
  it("secrets differ per webhook", async () => {
    const s = await setup();
    const a = await api("POST", s.base, { url: GOOD, events: ["order.paid"] }, { token: s.owner.token });
    const b = await api("POST", s.base, { url: GOOD, events: ["order.paid"] }, { token: s.owner.token });
    expect(a.body.secret).not.toBe(b.body.secret);
  });
  it("all 5 event types accepted; 0, 6, unknown, non-string, non-array rejected", async () => {
    const s = await setup(); const t = s.owner.token;
    expect((await api("POST", s.base, { url: GOOD, events: EVENTS }, { token: t })).status).toBe(201);
    for (const events of [[], [...EVENTS, "x"], ["bogus"], ["ORDER.PAID"], [5], [null], "order.paid", {}, null, undefined, [["order.paid"]]])
      expectError(await api("POST", s.base, { url: GOOD, events }, { token: t }), 400, "validation_error");
  });
  it("url validation: scheme, length, type, userinfo", async () => {
    const s = await setup(); const t = s.owner.token;
    const bad: unknown[] = ["ftp://example.com/x", "file:///etc/passwd", "javascript:alert(1)", "gopher://example.com", "example.com/hook", "//example.com", "", " ", "http://", "https://", 5, null, undefined, {}, ["https://example.com"],
      "https://user@example.com/", "https://user:pw@example.com/", "https://:pw@example.com/", "https://example.com@evil.com@example.com/",
      "https://example.com/" + "a".repeat(2048), "https://exa\u0000mple.com/"];
    for (const url of bad) expectError(await api("POST", s.base, { url, events: ["order.paid"] }, { token: t }), 400, "validation_error");
    const ok = "https://h.nx-zz.invalid/" + "a".repeat(2048 - "https://h.nx-zz.invalid/".length);
    expect(ok.length).toBe(2048);
    expect((await api("POST", s.base, { url: ok, events: ["order.paid"] }, { token: t })).status).toBe(201);
    expect((await api("POST", s.base, { url: "http://h.nx-zz.invalid:8080/p?q=1", events: ["order.paid"] }, { token: t })).status).toBe(201);
    expectError(await api("POST", s.base, undefined, { token: t, raw: "{bad" }), 400, "validation_error");
    expectError(await api("POST", s.base, {}, { token: t }), 400, "validation_error");
  });
  it("check order: 401 -> 404 -> 403 -> 400", async () => {
    const s = await setup(); const wid = "whk_AAAAAAAAAAAAAAAAAAAAAA";
    expectError(await api("POST", s.base, {}), 401, "unauthenticated");
    expectError(await api("GET", s.base), 401, "unauthenticated");
    expectError(await api("DELETE", `${s.base}/${wid}`), 401, "unauthenticated");
    expectError(await api("GET", `${s.base}/${wid}/deliveries`), 401, "unauthenticated");
    expectError(await api("POST", s.base, {}, { token: s.other.token }), 404, "not_found");
    expectError(await api("POST", s.base, {}, { token: s.staff.token }), 403, "forbidden");
    expectError(await api("POST", s.base, {}, { token: s.owner.token }), 400, "validation_error");
    expectError(await api("POST", "/api/orgs/org_AAAAAAAAAAAAAAAAAAAAAA/webhooks", {}, { token: s.owner.token }), 404, "not_found");
    expectError(await api("GET", "/api/orgs/org_AAAAAAAAAAAAAAAAAAAAAA/webhooks", undefined, { token: s.owner.token }), 404, "not_found");
  });
  it("staff 403 on every route; non-member 404 on every route", async () => {
    const s = await setup();
    const w = (await api("POST", s.base, { url: GOOD, events: ["order.paid"] }, { token: s.owner.token })).body.webhook;
    const routes: [string, string, any][] = [["POST", s.base, { url: GOOD, events: ["order.paid"] }], ["GET", s.base, undefined], ["DELETE", `${s.base}/${w.id}`, undefined], ["GET", `${s.base}/${w.id}/deliveries`, undefined]];
    for (const [m, p, b] of routes) {
      expectError(await api(m, p, b, { token: s.staff.token }), 403, "forbidden");
      expectError(await api(m, p, b, { token: s.other.token }), 404, "not_found");
    }
    expect((await api("GET", s.base, undefined, { token: s.owner.token })).body.items.length).toBe(1);
  });
  it("cross-tenant: webhook id of org A under org B is 404 for delete and deliveries; stays alive", async () => {
    const a = await setup(), b = await setup();
    const w = (await api("POST", a.base, { url: GOOD, events: ["order.paid"] }, { token: a.owner.token })).body.webhook;
    expectError(await api("DELETE", `${b.base}/${w.id}`, undefined, { token: b.owner.token }), 404, "not_found");
    expectError(await api("GET", `${b.base}/${w.id}/deliveries`, undefined, { token: b.owner.token }), 404, "not_found");
    expectError(await api("DELETE", `${a.base}/${w.id}`, undefined, { token: b.owner.token }), 404, "not_found");
    expect((await api("GET", a.base, undefined, { token: a.owner.token })).body.items.length).toBe(1);
    expect((await api("GET", b.base, undefined, { token: b.owner.token })).body.items.length).toBe(0);
    for (const bad of ["x", "whk_short", "' OR 1=1 --", "00000000-0000-0000-0000-000000000000"])
      expectError(await api("DELETE", `${a.base}/${encodeURIComponent(bad)}`, undefined, { token: a.owner.token }), 404, "not_found");
  });
  it("pagination 400 on webhook list and deliveries", async () => {
    const s = await setup(); const t = s.owner.token;
    const w = (await api("POST", s.base, { url: GOOD, events: ["order.paid"] }, { token: t })).body.webhook;
    for (const q of ["limit=0", "limit=-1", "limit=abc", "cursor=garbage", "limit=1&limit=2"]) {
      expectError(await api("GET", `${s.base}?${q}`, undefined, { token: t }), 400, "validation_error");
      expectError(await api("GET", `${s.base}/${w.id}/deliveries?${q}`, undefined, { token: t }), 400, "validation_error");
    }
  });
  it("undocumented GET/PATCH/PUT on single webhook never 5xx and never mutate (contract question)", async () => {
    const s = await setup(); const t = s.owner.token;
    const w = (await api("POST", s.base, { url: GOOD, events: ["order.paid"] }, { token: t })).body.webhook;
    for (const m of ["GET", "PATCH", "PUT"]) {
      const r = await api(m, `${s.base}/${w.id}`, m === "GET" ? undefined : { url: "https://evil.example.org/" }, { token: t });
      expect([404, 405]).toContain(r.status);
    }
    expect((await api("GET", s.base, undefined, { token: t })).body.items[0].url).toBe(GOOD);
  });
  it("parallel creates: all 201, no 5xx, distinct secrets", async () => {
    const s = await setup();
    const rs = await parallel(15, () => api("POST", s.base, { url: GOOD, events: ["order.paid"] }, { token: s.owner.token }));
    expect(rs.filter(r => r.status >= 500).length).toBe(0);
    expect(rs.filter(r => r.status === 201).length).toBe(15);
    expect(new Set(rs.map(r => r.body.secret)).size).toBe(15);
  });
});

const BLOCKED = [
  "http://localhost/", "http://LOCALHOST/", "http://localhost./", "http://foo.localhost/", "http://localhost:8080/x",
  "http://127.0.0.1/", "http://127.0.0.1:8080/", "http://127.1/", "http://127.0.1/", "http://127.255.255.254/", "http://127.0.0.2/",
  "http://2130706433/", "http://0x7f000001/", "http://0x7f.1/", "http://0x7f.0.0.1/", "http://017700000001/", "http://0177.0.0.1/", "http://0177.0.0.01/", "http://0x7F.0X0.0.1/",
  "http://0/", "http://0.0.0.0/", "http://0.0.0.0:8080/", "http://00.00.00.00/",
  "http://169.254.169.254/", "http://169.254.169.254/latest/meta-data/", "http://2852039166/", "http://0xa9fea9fe/", "http://0251.0376.0251.0376/", "http://169.254.0.1/",
  "http://[::1]/", "http://[::1]:80/", "http://[0:0:0:0:0:0:0:1]/", "http://[::]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/", "http://[::ffff:a9fe:a9fe]/", "http://[::ffff:10.0.0.1]/", "http://[0:0:0:0:0:ffff:127.0.0.1]/", "http://[::127.0.0.1]/",
  "http://[fe80::1]/", "http://[fc00::1]/", "http://[fd00:ec2::254]/", "http://[fd12:3456::1]/", "http://[64:ff9b::7f00:1]/", "http://[2002:7f00:1::]/",
  "http://10.0.0.1/", "http://10.255.255.255/", "http://172.16.0.1/", "http://172.31.255.255/", "http://192.168.0.1/", "http://192.168.255.255/", "http://3232235521/", "http://167772161/", "http://0xc0a80001/",
  "http://100.64.0.1/", "http://100.127.255.255/", "http://100.100.100.200/", "http://100.64.0.0/",
  "http://192.0.0.1/", "http://198.18.0.1/", "http://224.0.0.1/", "http://240.0.0.1/", "http://255.255.255.255/",
  "https://127.0.0.1/", "https://localhost/", "https://169.254.169.254/",
  "http://127.0.0.1%2f@example.com/", "http://example.com\\@127.0.0.1/", "http://127.0.0.1#@example.com/", "http://127.0.0.1\\.example.com/",
  "http://127。0。0。1/", "http://０x7f.1/", "http://127.0.0.1./", "http://127.0.0.1.:8080/",
];
const PUBLIC = [
  "http://8.8.8.8/", "http://1.1.1.1:8080/", "http://100.63.255.255/", "http://100.128.0.1/", "http://172.15.255.255/", "http://172.32.0.1/", "http://192.169.0.1/", "http://169.253.0.1/", "http://11.0.0.1/", "http://126.255.255.255/", "http://128.0.0.1/",
  "http://[2606:4700:4700::1111]/", "https://h.nx-zz.invalid/", "https://hooks.nx-zz.invalid:8443/a?b=c#d",
];

describe("SSRF guard at registration", () => {
  it("blocked addresses and encodings are all 400 validation_error", async () => {
    const s = await setup(); const t = s.owner.token;
    const leaks: string[] = [];
    for (const url of BLOCKED) {
      const r = await api("POST", s.base, { url, events: ["order.paid"] }, { token: t });
      if (r.status !== 400 || r.body?.error?.code !== "validation_error") leaks.push(`${url} -> ${r.status}`);
    }
    expect(leaks).toEqual([]);
    expect((await api("GET", s.base, undefined, { token: t })).body.items.length).toBe(0);
  });
  it("public IP literals and ranges just outside the blocks are accepted (no over-blocking)", async () => {
    const s = await setup(); const t = s.owner.token;
    const wrong: string[] = [];
    for (const url of PUBLIC) {
      const r = await api("POST", s.base, { url, events: ["order.paid"] }, { token: t });
      if (r.status !== 201) wrong.push(`${url} -> ${r.status}`);
    }
    expect(wrong).toEqual([]);
  });
  it("rejected URL emits no secret", async () => {
    const s = await setup();
    const r = await api("POST", s.base, { url: "http://127.0.0.1/", events: ["order.paid"] }, { token: s.owner.token });
    expect(r.status).toBe(400); expect(r.text).not.toMatch(/secret/i);
  });
  it("empty allow-list stack: localhost not allow-listed", async () => {
    const s = await setup();
    expectError(await api("POST", s.base, { url: "http://localhost:9/", events: ["order.paid"] }, { token: s.owner.token }), 400, "validation_error");
  });
});

// Allow-list tests need a stack started with WEBHOOK_ALLOWED_HOSTS="Hooks.Example.Test,127.0.0.1"; set ALLOW_API_URL to it.
const ALLOW = process.env.ALLOW_API_URL;
describe.runIf(!!ALLOW)("SSRF allow-list (ALLOW_API_URL stack)", () => {
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const r = await fetch(ALLOW!.replace(/\/$/, "") + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) as any };
  };
  const sd = async () => {
    const reg = await call("POST", "/api/auth/register", { email: uniqueEmail("al"), password: PW, name: "T" });
    const t = reg.body.token; const o = await call("POST", "/api/orgs", { name: "o", slug: slug() }, t);
    return { t, base: `/api/orgs/${o.body.org.id}/webhooks` };
  };
  it("exact host in any case is allowed, incl. port and https", async () => {
    const { t, base } = await sd();
    for (const url of ["http://hooks.example.test/x", "http://HOOKS.EXAMPLE.TEST/x", "https://Hooks.Example.Test:8443/x", "http://127.0.0.1:9/x", "http://127.0.0.1/"])
      expect((await call("POST", base, { url, events: ["order.paid"] }, t)).status, url).toBe(201);
  });
  it("allow-list is exact: other loopback/private hosts and tricks stay blocked", async () => {
    const { t, base } = await sd();
    for (const url of ["http://localhost/", "http://127.0.0.2/", "http://[::1]/", "http://10.0.0.1/", "http://169.254.169.254/", "http://[::ffff:127.0.0.2]/",
      "http://user@127.0.0.1/", "http://user:pw@hooks.example.test/", "ftp://127.0.0.1/", "file://hooks.example.test/etc/passwd", "http://127.0.0.1.nip.invalid@127.0.0.2/"])
      expect((await call("POST", base, { url, events: ["order.paid"] }, t)).status, url).toBe(400);
  });
});
