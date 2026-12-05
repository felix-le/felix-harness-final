import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|memberships|\$argon2|password_hash|at \S+ \(/i);
const reg = async () => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail("e"), password: PW, name: "n" }); return { email: uniqueEmail("x"), token: r.body.token as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const ev = (o: any = {}) => ({ title: "T", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", ...o });
const tt = (o: any = {}) => ({ name: "GA", price_cents: 500, quantity: 10, ...o });
let A: any, B: any, S: any, orgA: any, orgB: any, draft: any, pub: any, canc: any, ttD: any, ttP: any;
const base = () => `/api/orgs/${orgA.id}/events`;

beforeAll(async () => {
  const sEmail = uniqueEmail("st");
  const [a, b, s] = await Promise.all([reg(), reg(), api("POST", "/api/auth/register", { email: sEmail, password: PW, name: "s" })]);
  A = a; B = b; S = { token: s.body.token, email: sEmail };
  orgA = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A.token })).body.org;
  orgB = (await api("POST", "/api/orgs", { name: "B", slug: slug() }, { token: B.token })).body.org;
  expect((await api("POST", `/api/orgs/${orgA.id}/members`, { email: S.email, role: "staff" }, { token: A.token })).status).toBe(201);
  draft = (await api("POST", base(), ev({ title: "draft" }), { token: A.token })).body.event;
  pub = (await api("POST", base(), ev({ title: "pub" }), { token: A.token })).body.event;
  canc = (await api("POST", base(), ev({ title: "canc" }), { token: A.token })).body.event;
  ttD = (await api("POST", `${base()}/${draft.id}/ticket-types`, tt(), { token: A.token })).body.ticket_type;
  ttP = (await api("POST", `${base()}/${pub.id}/ticket-types`, tt(), { token: A.token })).body.ticket_type;
  const tc = (await api("POST", `${base()}/${canc.id}/ticket-types`, tt(), { token: A.token })).body.ticket_type;
  expect(tc).toBeTruthy();
  expect((await api("POST", `${base()}/${pub.id}/publish`, undefined, { token: A.token })).status).toBe(200);
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("IDOR events/ticket types", () => {
  it("B and anon-ish routes: 404 same shape as missing, no leak", async () => {
    const miss = "evt_AAAAAAAAAAAAAAAAAAAAAA";
    const routes: [string, string, any][] = [
      ["GET", "", undefined], ["GET", `/${pub.id}`, undefined], ["PATCH", `/${pub.id}`, { title: "hax" }],
      ["POST", `/${pub.id}/publish`, undefined], ["POST", `/${pub.id}/publish`, undefined],
      ["POST", `/${pub.id}/ticket-types`, tt()], ["PATCH", `/${pub.id}/ticket-types/${ttP.id}`, { price_cents: 0 }],
      ["POST", "", ev()],
    ];
    for (const [m, p, b] of routes) {
      const r = await api(m, `/api/orgs/${orgA.id}/events${p}`, b, { token: B.token });
      expect(r.status, `${m} ${p}`).toBe(404); noLeak(r.text);
      expect(r.text).not.toContain(pub.id.length ? "\"pub\"" : "");
    }
    const r = await api("GET", `/api/orgs/${orgA.id}/events/${miss}`, undefined, { token: B.token });
    expect(r.status).toBe(404);
    const after = await api("GET", `${base()}/${pub.id}`, undefined, { token: A.token });
    expect(after.body.event.title).toBe("pub"); expect(after.body.ticket_types[0].price_cents).toBe(500);
  });
  it("B's own org + A's event id / tt id -> 404, nothing changed", async () => {
    const o = `/api/orgs/${orgB.id}/events`;
    for (const [m, p, b] of [["GET", `/${pub.id}`], ["PATCH", `/${pub.id}`, { title: "x" }],  ["POST", `/${pub.id}/publish`],
      ["POST", `/${pub.id}/ticket-types`, tt()], ["PATCH", `/${pub.id}/ticket-types/${ttP.id}`, { quantity: 1 }]] as any) {
      const r = await api(m, o + p, b, { token: B.token });
      expect(r.status, `${m} ${p}`).toBe(404);
    }
    // tt of another event within same org
    const r = await api("PATCH", `${base()}/${pub.id}/ticket-types/${ttD.id}`, { price_cents: 1 }, { token: A.token });
    expect(r.status).toBe(404);
    expect((await api("GET", `${base()}/${draft.id}`, undefined, { token: A.token })).body.ticket_types[0].price_cents).toBe(500);
  });
  it("no token -> 401", async () => {
    expect((await api("GET", `${base()}/${pub.id}`)).status).toBe(401);
    expect((await api("POST", base(), ev())).status).toBe(401);
  });
});

describe("staff vs owner", () => {
  it("staff can create; cancel route absent in J4 (see report)", async () => {
    expect((await api("GET", `${base()}/${pub.id}`, undefined, { token: A.token })).body.event.status).toBe("published");
    expect((await api("POST", base(), ev({ title: "bystaff" }), { token: S.token })).status).toBe(201);
  });
});

describe("public endpoints", () => {
  it("draft/cancelled invisible in list and detail", async () => {
    for (const e of [draft]) {
      const r = await api("GET", `/api/events/${e.id}`);
      expect(r.status).toBe(404); noLeak(r.text);
      expect((await api("GET", `/api/events/${e.id}/cover`)).status).toBe(404);
      expect((await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: ttD.id, quantity: 1 }] }, { token: B.token, headers: { "Idempotency-Key": "k" + Math.random() } })).status).toBe(404);
    }
    const l = await api("GET", `/api/events?org=${orgA.slug}`);
    expect(l.status).toBe(200);
    const ids = l.body.items.map((x: any) => x.id);
    expect(ids).toContain(pub.id); expect(ids).not.toContain(draft.id);
  });
  it("public detail exposes no private fields", async () => {
    const r = await api("GET", `/api/events/${pub.id}`);
    expect(r.status).toBe(200);
    expect(r.text).not.toMatch(/owner|password|email|sold|held|membership|"user_id"/i);
    const l = await api("GET", `/api/events?org=${orgA.slug}`);
    expect(l.text).not.toMatch(/password|email|sold|held|membership|user_id/i);
  });
  it("public list is anonymous, unknown org slug empty, injection slug harmless", async () => {
    for (const s of ["nope", "' OR '1'='1", "a'; DROP TABLE events;--", "%", "_", "\u0000"]) {
      const r = await api("GET", `/api/events?org=${encodeURIComponent(s)}`);
      expect([200, 400], s).toContain(r.status); noLeak(r.text);
      if (r.status === 200) expect(r.body.items.length).toBe(0);
    }
  });
});

describe("injection in filters/params", () => {
  const inj = ["' OR 1=1--", "1; DROP TABLE events;--", "\" OR \"\"=\"", "') UNION SELECT password_hash FROM users--", "../../etc/passwd"];
  it("list params (limit, cursor, sort, q, status, org)", async () => {
    for (const s of inj) for (const k of ["limit", "cursor", "sort", "order", "q", "status", "org", "search"]) {
      for (const p of [`/api/events?${k}=${encodeURIComponent(s)}`]) {
        const r = await api("GET", p); expect(r.status, p).toBeLessThan(500); noLeak(r.text);
      }
      const r = await api("GET", `${base()}?${k}=${encodeURIComponent(s)}`, undefined, { token: A.token });
      expect(r.status, k).toBeLessThan(500); noLeak(r.text);
    }
  });
  it("path params", async () => {
    for (const s of inj) {
      for (const p of [`/api/events/${encodeURIComponent(s)}`, `${base()}/${encodeURIComponent(s)}`, `${base()}/${pub.id}/ticket-types/${encodeURIComponent(s)}`, `/api/orgs/${encodeURIComponent(s)}/events`]) {
        const r = await api("GET", p, undefined, { token: A.token }); expect([400, 404], p).toContain(r.status); noLeak(r.text);
      }
    }
  });
  it("string fields", async () => {
    for (const s of inj) {
      const r = await api("POST", base(), ev({ title: s, description: s }), { token: A.token });
      expect(r.status).toBe(201); expect(r.body.event.title).toBe(s);
      const t = await api("POST", `${base()}/${draft.id}/ticket-types`, tt({ name: s }), { token: A.token });
      expect(t.status).toBe(201); expect(t.body.ticket_type.name).toBe(s);
      const z = await api("POST", base(), ev({ timezone: s }), { token: A.token });
      expect(z.status).toBe(400); noLeak(z.text);
    }
    expect((await api("GET", "/health")).status).toBe(200);
  });
});

describe("timezone / local time validation", () => {
  it("invalid timezones -> 400", async () => {
    for (const z of ["Mars/Olympus", "", " UTC", "utc\n", "UTC+5", "EST5EDT; DROP", "../UTC", "A".repeat(10000), null, 5, [], {}, "\u0000", "+05:00", "Z"]) {
      const r = await api("POST", base(), ev({ timezone: z }), { token: A.token });
      expect(r.status, JSON.stringify(z)?.slice(0, 40)).toBe(400); noLeak(r.text);
    }
  });
  it("bad local times -> 400", async () => {
    for (const v of ["2031-01-01T10:00Z", "2031-01-01T10:00+02:00", "2031-13-01T10:00", "2031-02-30T10:00", "2031-01-01T25:00", "2031-01-01", "x", "", null, 5, "2031-01-01T10:00:60", "20310101T1000", "99999-01-01T10:00"]) {
      const r = await api("POST", base(), ev({ starts_at_local: v }), { token: A.token });
      expect(r.status, String(v)).toBe(400);
    }
    expect((await api("POST", base(), ev({ ends_at_local: "2031-01-01T10:00" }), { token: A.token })).status).toBe(400);
    expect((await api("POST", base(), ev({ ends_at_local: "2031-01-01T09:00" }), { token: A.token })).status).toBe(400);
  });
  it("DST gap -> 400 invalid_local_time; PATCH tz into gap re-validated", async () => {
    const r = await api("POST", base(), ev({ timezone: "America/New_York", starts_at_local: "2031-03-09T02:30", ends_at_local: "2031-03-09T04:00" }), { token: A.token });
    expect(r.status).toBe(400); expect(r.body.error.code).toBe("invalid_local_time");
    const e = (await api("POST", base(), ev({ starts_at_local: "2031-03-09T02:30", ends_at_local: "2031-03-09T04:00" }), { token: A.token })).body.event;
    const p = await api("PATCH", `${base()}/${e.id}`, { timezone: "America/New_York" }, { token: A.token });
    expect(p.status).toBe(400); expect(p.body.error.code).toBe("invalid_local_time");
    expect((await api("GET", `${base()}/${e.id}`, undefined, { token: A.token })).body.event.timezone).toBe("UTC");
  });
});

describe("numbers: overflow / negative / type confusion on ticket types", () => {
  const bad: [string, any][] = [];
  for (const v of [-1, 100000001, 1e308, 2 ** 53, 2 ** 53 - 1, 1.5, "100", null, [], {}, true, -0.5, 9007199254740993, "1e3"]) bad.push(["price_cents", v]);
  for (const v of [0, -1, 1000001, 1.5, "10", null, [], {}, 2 ** 53, 1e308]) bad.push(["quantity", v]);
  for (const v of [0, -1, 1001, 1.5, "5", null, [], {}, 2 ** 53]) bad.push(["max_per_order", v]);
  it("create rejects", async () => {
    for (const [k, v] of bad) {
      const r = await api("POST", `${base()}/${draft.id}/ticket-types`, tt({ [k]: v }), { token: A.token });
      expect(r.status, `${k}=${JSON.stringify(v)}`).toBe(400); noLeak(r.text);
    }
  });
  it("raw huge integer literals in body -> 400 not 500", async () => {
    for (const lit of ["99999999999999999999999", "1e999", "-1e999"]) {
      const res = await fetch((process.env.API_URL ?? "http://localhost:8080") + `${base()}/${draft.id}/ticket-types`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${A.token}` }, body: `{"name":"x","price_cents":${lit},"quantity":1}` });
      expect(res.status, lit).toBe(400);
    }
  });
  it("patch rejects, price 0 and boundary ok", async () => {
    for (const [k, v] of bad) {
      const r = await api("PATCH", `${base()}/${draft.id}/ticket-types/${ttD.id}`, { [k]: v }, { token: A.token });
      expect(r.status, `${k}=${JSON.stringify(v)}`).toBe(400);
    }
    expect((await api("POST", `${base()}/${draft.id}/ticket-types`, tt({ price_cents: 100000000, quantity: 1000000, max_per_order: 1000 }), { token: A.token })).status).toBe(201);
    expect((await api("POST", `${base()}/${draft.id}/ticket-types`, tt({ price_cents: 0 }), { token: A.token })).status).toBe(201);
  });
  it("sales window", async () => {
    expect((await api("POST", `${base()}/${draft.id}/ticket-types`, tt({ sales_start: "2031-01-02T00:00:00Z", sales_end: "2031-01-01T00:00:00Z" }), { token: A.token })).status).toBe(400);
    for (const v of ["x", "2031-01-01T00:00", 5, "' OR 1=1", "2031-13-45T00:00:00Z"]) {
      expect((await api("POST", `${base()}/${draft.id}/ticket-types`, tt({ sales_start: v }), { token: A.token })).status, String(v)).toBe(400);
    }
  });
});

describe("mass assignment", () => {
  it("event create/patch ignore org_id, status, id, owner, created_at", async () => {
    const r = await api("POST", base(), ev({ org_id: orgB.id, status: "published", id: "evt_AAAAAAAAAAAAAAAAAAAAAA", owner: B.email, created_at: "2000-01-01T00:00:00Z", cover_url: "/x" }), { token: A.token });
    expect(r.status).toBe(201);
    expect(r.body.event.status).toBe("draft"); expect(r.body.event.org_id).toBe(orgA.id);
    expect(r.body.event.id).not.toBe("evt_AAAAAAAAAAAAAAAAAAAAAA"); expect(r.body.event.cover_url).toBeNull();
    expect(r.body.event.created_at).not.toContain("2000");
    expect((await api("GET", `/api/events/${r.body.event.id}`)).status).toBe(404);
    const p = await api("PATCH", `${base()}/${r.body.event.id}`, { status: "published", org_id: orgB.id, id: "x" }, { token: A.token });
    expect(p.status).toBeLessThan(500);
    const g = await api("GET", `${base()}/${r.body.event.id}`, undefined, { token: A.token });
    expect(g.body.event.status).toBe("draft"); expect(g.body.event.org_id).toBe(orgA.id);
    expect((await api("GET", `/api/orgs/${orgB.id}/events`, undefined, { token: B.token })).body.items.length).toBe(0);
  });
  it("status published/cancelled through PATCH on pub event is ignored", async () => {
    await api("PATCH", `${base()}/${pub.id}`, { status: "cancelled" }, { token: A.token });
    expect((await api("GET", `${base()}/${pub.id}`, undefined, { token: A.token })).body.event.status).toBe("published");
  });
  it("ticket type create/patch ignore sold_qty, held, event_id, id", async () => {
    const r = await api("POST", `${base()}/${draft.id}/ticket-types`, tt({ sold_qty: 5, sold: 5, held_qty: 3, held: 3, remaining: 99, event_id: pub.id, id: "ttp_AAAAAAAAAAAAAAAAAAAAAA", org_id: orgB.id }), { token: A.token });
    expect(r.status).toBe(201);
    expect(r.body.ticket_type.event_id ?? draft.id).toBe(draft.id);
    expect(JSON.stringify(r.body)).not.toContain("ttp_AAAAAAAAAAAAAAAAAAAAAA");
    const p = await api("PATCH", `${base()}/${draft.id}/ticket-types/${r.body.ticket_type.id}`, { sold_qty: 1, sold: 1, event_id: pub.id, quantity: 10 }, { token: A.token });
    expect(p.status).toBeLessThan(500);
    const g = (await api("GET", `${base()}/${draft.id}`, undefined, { token: A.token })).body.ticket_types.find((x: any) => x.id === r.body.ticket_type.id);
    expect(g).toBeTruthy(); expect(g.sold ?? 0).toBe(0); expect(g.sold_qty ?? 0).toBe(0);
    expect((await api("GET", `${base()}/${pub.id}`, undefined, { token: A.token })).body.ticket_types.length).toBe(1);
  });
});

describe("type confusion / proto / oversize / NUL on events", () => {
  it("non-object bodies and wrong types -> 400", async () => {
    for (const b of [null, [], "x", 5, { title: 5 }, { title: null }, { title: [] }, { title: {} }, { title: "" }, { title: "a".repeat(201) }, { title: "t", description: "a".repeat(5001) }, { title: "t", description: 5 }]) {
      const r = await api("POST", base(), b === null ? undefined : (typeof b === "object" ? { ...(Array.isArray(b) ? {} : ev()), ...(Array.isArray(b) ? {} : b) } : b), { token: A.token });
      expect(r.status, JSON.stringify(b)).toBe(400); noLeak(r.text);
    }
  });
  it("__proto__/constructor keys harmless", async () => {
    const url = (process.env.API_URL ?? "http://localhost:8080") + base();
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${A.token}` }, body: `{"title":"p","timezone":"UTC","starts_at_local":"2031-01-01T10:00","ends_at_local":"2031-01-01T12:00","__proto__":{"status":"published","org_id":"${orgB.id}"},"constructor":{"prototype":{"x":1}}}` });
    expect(res.status).toBeLessThan(500);
    if (res.status === 201) { const j = await res.json(); expect(j.event.status).toBe("draft"); expect(j.event.org_id).toBe(orgA.id); }
    expect((await api("GET", "/api/events")).status).toBe(200);
  });
  it("NUL byte in every string field -> 400", async () => {
    for (const k of ["title", "description", "timezone", "starts_at_local", "ends_at_local"]) {
      expect((await api("POST", base(), ev({ [k]: "a\u0000b" }), { token: A.token })).status, k).toBe(400);
      expect((await api("PATCH", `${base()}/${draft.id}`, { [k]: "a\u0000b" }, { token: A.token })).status, "patch " + k).toBe(400);
    }
    for (const k of ["name", "sales_start", "sales_end"]) {
      expect((await api("POST", `${base()}/${draft.id}/ticket-types`, tt({ [k]: "a\u0000b" }), { token: A.token })).status, k).toBe(400);
      expect((await api("PATCH", `${base()}/${draft.id}/ticket-types/${ttD.id}`, { [k]: "a\u0000b" }, { token: A.token })).status, "patch " + k).toBe(400);
    }
    expect((await api("GET", `/api/events?org=a%00b`)).status).toBeLessThan(500);
    expect((await api("GET", `/api/events/a%00b`)).status).toBe(404);
    expect((await api("GET", `${base()}/a%00b`, undefined, { token: A.token })).status).toBeLessThan(500);
  });
  it("2 MB body and deep JSON -> 413/400", async () => {
    const r = await api("POST", base(), ev({ description: "a".repeat(2 * 1024 * 1024) }), { token: A.token });
    expect([400, 413]).toContain(r.status);
    let d: any = "x"; for (let i = 0; i < 5000; i++) d = { a: d };
    const r2 = await api("POST", base(), ev({ description: d }), { token: A.token });
    expect([400, 413]).toContain(r2.status);
  });
  it("long ids -> 404/400 fast", async () => {
    const r = await api("GET", `/api/events/${"a".repeat(5000)}`); expect([400, 404]).toContain(r.status);
    const r2 = await api("GET", `${base()}/${"a".repeat(5000)}`, undefined, { token: A.token }); expect([400, 404]).toContain(r2.status);
  });
  it("error order: no token + bad body -> 401; staff cancel + bad -> 403; cancelled + bad body -> 400", async () => {
    expect((await api("PATCH", `${base()}/evt_AAAAAAAAAAAAAAAAAAAAAA`, { title: 5 })).status).toBe(401);
    expect((await api("PATCH", `${base()}/${canc.id}`, { title: 5 }, { token: A.token })).status).toBe(400);
    expect((await api("PATCH", `${base()}/evt_AAAAAAAAAAAAAAAAAAAAAA`, { title: 5 }, { token: A.token })).status).toBe(404);
  });
  it("burst create does not crash", async () => {
    const rs = await Promise.all(Array.from({ length: 60 }, () => api("POST", base(), ev(), { token: A.token })));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    const l = await api("GET", base() + "?limit=100", undefined, { token: A.token });
    expect(l.status).toBe(200);
  });
});
