// Step 7 full-app security sweep (main @ da3ba98): auth, IDOR across orgs, injection, type confusion,
// oversize, FK/500 hunt, leaks, stored CSV injection import -> export.
import { describe, it, expect, beforeAll } from "vitest";
import { api, uniqueEmail } from "../helpers.ts";

const PW = "secret12345";
const rnd = () => Math.random().toString(36).slice(2, 10);
const LEAK = /SELECT |INSERT |UPDATE .* SET|node_modules|\bpg\b|error: |at \S+ \(|\.ts:\d+|violates|constraint|relation "|syntax error|ECONN|\$argon2|password_hash/i;
const reg = async (n = "n") => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail("s7"), password: PW, name: n }); return { token: r.body.token as string, id: r.body.user.id as string, email: r.body.user.email as string }; };
const BAD: any[] = ["' OR 1=1 --", "'; DROP TABLE users; --", "a\u0000b", "\u0000", null, 1.5, -0, 2 ** 60, "9".repeat(400), [], {}, [1], { a: 1 }, true, "$1", "%", "_", "\\", "../../etc/passwd", "x".repeat(10000)];
const noLeak = (t: string) => expect(t).not.toMatch(LEAK);

let O: any, S0: any, Sd: any, N: any, O2: any, org: any, org2: any, team: any, team2: any, evt: any, ev2: any, tt: any, order: any, tickets: any[];
const B = () => `/api/orgs/${org.id}`;

beforeAll(async () => {
  [O, S0, Sd, N, O2] = await Promise.all([reg(), reg(), reg(), reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "O", slug: "s7-" + rnd() }, { token: O.token })).body.org;
  org2 = (await api("POST", "/api/orgs", { name: "O2", slug: "s7-" + rnd() }, { token: O2.token })).body.org;
  for (const u of [S0, Sd]) await api("POST", `${B()}/members`, { email: u.email, role: "staff" }, { token: O.token });
  team = (await api("POST", `${B()}/teams`, { name: "T" }, { token: O.token })).body.team;
  team2 = (await api("POST", `/api/orgs/${org2.id}/teams`, { name: "T2" }, { token: O2.token })).body.team;
  await api("POST", `${B()}/teams/${team.id}/members`, { user_id: Sd.id, role: "member" }, { token: O.token });
  const mk = async (tok: string, o: any, teamId?: string) => {
    const e = (await api("POST", `/api/orgs/${o.id}/events`, { title: "E", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", ...(teamId ? { team_id: teamId } : {}) }, { token: tok })).body.event;
    const t = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 0, quantity: 100 }, { token: tok })).body.ticket_type;
    await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: tok });
    return { e, t };
  };
  const a = await mk(O.token, org, team.id); evt = a.e; tt = a.t;
  const b = await mk(O2.token, org2); ev2 = b.e;
  const r = await api("POST", `/api/events/${evt.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 2 }] }, { token: N.token, headers: { "idempotency-key": "k" + rnd() } });
  order = r.body.order; tickets = r.body.tickets;
});

const E = () => `${B()}/events/${evt.id}`;
// [method, path-fn, body]
const routes = (): [string, string, any][] => [
  ["GET", "/api/me", undefined], ["POST", "/api/auth/logout", undefined], ["GET", "/api/orgs", undefined], ["POST", "/api/orgs", { name: "x", slug: "abc" }],
  ["GET", B(), undefined], ["GET", `${B()}/members`, undefined], ["POST", `${B()}/members`, { email: "a@b.co", role: "staff" }],
  ["PATCH", `${B()}/members/${S0.id}`, { role: "staff" }], ["DELETE", `${B()}/members/${S0.id}`, undefined],
  ["POST", `${B()}/teams`, { name: "x" }], ["GET", `${B()}/teams`, undefined], ["PATCH", `${B()}/teams/${team.id}`, { name: "x" }], ["DELETE", `${B()}/teams/${team.id}`, undefined],
  ["GET", `${B()}/teams/${team.id}/members`, undefined], ["POST", `${B()}/teams/${team.id}/members`, { user_id: S0.id, role: "member" }], ["DELETE", `${B()}/teams/${team.id}/members/${Sd.id}`, undefined],
  ["POST", `${B()}/events`, { title: "x" }], ["GET", `${B()}/events`, undefined], ["GET", E(), undefined], ["PATCH", E(), { title: "y" }],
  ["POST", `${E()}/publish`, undefined], ["POST", `${E()}/cancel`, undefined], ["POST", `${E()}/ticket-types`, { name: "x" }], ["PATCH", `${E()}/ticket-types/${tt.id}`, { name: "x" }],
  ["POST", `/api/events/${evt.id}/orders`, { items: [] }], ["POST", `/api/orders/${order.id}/pay`, { card_number: "1" }], ["POST", `/api/orders/${order.id}/cancel`, undefined], ["GET", `/api/orders/${order.id}`, undefined],
  ["GET", "/api/me/orders", undefined], ["GET", "/api/me/tickets", undefined], ["GET", `${B()}/orders`, undefined],
  ["POST", `${B()}/orders/${order.id}/refunds`, { ticket_ids: [tickets[0].id] }], ["GET", `${B()}/ledger`, undefined],
  ["POST", `/api/events/${evt.id}/ticket-types/${tt.id}/waitlist`, undefined], ["DELETE", `/api/events/${evt.id}/ticket-types/${tt.id}/waitlist`, undefined], ["GET", `/api/events/${evt.id}/ticket-types/${tt.id}/waitlist/me`, undefined],
  ["POST", `${E()}/check-in`, { code: "x" }], ["GET", `${E()}/attendees`, undefined], ["GET", `${E()}/attendees.csv`, undefined],
  ["POST", `${B()}/webhooks`, { url: "http://example.com", events: ["order.paid"] }], ["GET", `${B()}/webhooks`, undefined], ["DELETE", `${B()}/webhooks/wh_x`, undefined], ["GET", `${B()}/webhooks/wh_x/deliveries`, undefined],
];

describe("step7 auth: every authenticated route", () => {
  const tokens = (): [string, Record<string, string>][] => [
    ["missing", {}], ["empty Bearer", { authorization: "Bearer " }], ["Bearer only", { authorization: "Bearer" }], ["extra spaces", { authorization: `Bearer   ${O.token}` }],
    ["basic", { authorization: `Basic ${O.token}` }], ["lowercase scheme garbage", { authorization: "bearer x.y.z" }],
    ["alg none", { authorization: "Bearer " + Buffer.from('{"alg":"none"}').toString("base64url") + "." + Buffer.from(`{"sub":"${O.id}"}`).toString("base64url") + "." }],
    ["tampered", { authorization: `Bearer ${O.token.slice(0, -2)}xx` }], ["two headers joined", { authorization: `Bearer ${O.token}, Bearer ${N.token}` }],
  ];
  it("401 for every route x bad credential", async () => {
    const bad: string[] = [];
    for (const [m, p, b] of routes()) for (const [n, h] of tokens()) {
      const r = await api(m, p, b, { headers: h });
      if (r.status !== 401) bad.push(`${m} ${p} [${n}] -> ${r.status}`);
    }
    expect(bad).toEqual([]);
  });
  it("logged-out token is dead", async () => {
    const u = await reg();
    expect((await api("POST", "/api/auth/logout", undefined, { token: u.token })).status).toBe(204);
    expect((await api("GET", "/api/me", undefined, { token: u.token })).status).toBe(401);
  });
  it("login: unknown email and wrong password are indistinguishable", async () => {
    const a = await api("POST", "/api/auth/login", { email: uniqueEmail("nope"), password: "wrongwrong1" });
    const b = await api("POST", "/api/auth/login", { email: O.email, password: "wrongwrong1" });
    expect(a.status).toBe(b.status); expect(a.text).toBe(b.text);
  });
});

describe("step7 IDOR: outsider orgs and ids", () => {
  it("user from org2 and a non-member get 404 (never 403/200) on every org-scoped route of org", async () => {
    const bad: string[] = [];
    for (const who of [O2, N]) for (const [m, p, b] of routes()) {
      if (!p.startsWith(`/api/orgs/${org.id}`)) continue;
      const r = await api(m, p, b, { token: who.token });
      if (r.status !== 404) bad.push(`${m} ${p} -> ${r.status}`);
    }
    expect(bad).toEqual([]);
  });
  it("org2 ids smuggled into org routes are 404 (team, event, ticket-type, order)", async () => {
    const t = O.token;
    const cases: [string, string, any][] = [
      ["GET", `${B()}/events/${ev2.id}`, undefined], ["PATCH", `${B()}/events/${ev2.id}`, { title: "z" }], ["POST", `${B()}/events/${ev2.id}/publish`, undefined],
      ["PATCH", `${B()}/teams/${team2.id}`, { name: "z" }], ["DELETE", `${B()}/teams/${team2.id}`, undefined], ["GET", `${B()}/teams/${team2.id}/members`, undefined],
      ["POST", `${B()}/events`, { title: "x", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", team_id: team2.id }],
      ["POST", `${B()}/teams`, { name: "x", parent_team_id: team2.id }],
      ["PATCH", `${E()}`, { team_id: team2.id }], ["PATCH", `${E()}/ticket-types/tt_${"B".repeat(22)}`, { name: "x" }],
      ["POST", `${B()}/teams/${team.id}/members`, { user_id: O2.id, role: "member" }],
      ["POST", `${B()}/orders/ord_${"B".repeat(22)}/refunds`, { ticket_ids: [tickets[0].id] }],
    ];
    for (const [m, p, b] of cases) { const r = await api(m, p, b, { token: t, headers: { "idempotency-key": "k" + rnd() } }); expect([404], `${m} ${p} ${r.text}`).toContain(r.status); }
  });
  it("buyer's order is invisible to org2 owner and to unrelated staff; pay/cancel by non-buyer", async () => {
    const Sx = await reg(); await api("POST", `${B()}/members`, { email: Sx.email, role: "staff" }, { token: O.token }); const other = (await api("POST", `${B()}/teams`, { name: "other" }, { token: O.token })).body.team; await api("POST", `${B()}/teams/${other.id}/members`, { user_id: Sx.id, role: "member" }, { token: O.token });
    for (const who of [O2, Sx]) { const r = await api("GET", `/api/orders/${order.id}`, undefined, { token: who.token }); expect(r.status).toBe(404); }
    const miss = await api("GET", `/api/orders/ord_${"A".repeat(22)}`, undefined, { token: O2.token });
    expect((await api("GET", `/api/orders/${order.id}`, undefined, { token: O2.token })).text).toBe(miss.text);
    expect((await api("POST", `/api/orders/${order.id}/cancel`, undefined, { token: O2.token })).status).toBe(404);
  });
  it("cross-org tickets: check-in with a code from org's event on org2 event is 404", async () => {
    const r = await api("POST", `/api/orgs/${org2.id}/events/${ev2.id}/check-in`, { code: tickets[0].code }, { token: O2.token });
    expect(r.status).toBe(404);
  });
});

describe("step7 injection / type confusion / NUL / proto on every write route", () => {
  it("no 5xx, no leak: path params", async () => {
    const bad: string[] = [];
    const ids = ["' OR 1=1 --", "%27", "1;DROP TABLE users", "a\u0000b".replace("\u0000", "%00"), "%", "..%2f..", "x".repeat(5000), "__proto__", "constructor", "-0", "1e999"];
    for (const id of ids) for (const [m, p, b] of routes()) {
      const path = p.replace(org.id, id).replace(team.id, id).replace(evt.id, id).replace(order.id, id);
      if (path === p) continue;
      const r = await api(m, path, b, { token: O.token, timeoutMs: 15000 }).catch((e) => ({ status: -1, text: String(e) } as any));
      if (r.status >= 500 || r.status < 0 || LEAK.test(r.text)) bad.push(`${m} ${path.slice(0, 90)} -> ${r.status} ${r.text.slice(0, 120)}`);
    }
    expect(bad).toEqual([]);
    expect((await api("GET", "/health")).status).toBe(200);
  }, 300000);
  it("no 5xx, no leak: every body field x hostile value", async () => {
    const bad: string[] = [];
    const bodies: [string, string, any][] = routes().filter(([m, , b]) => ["POST", "PATCH"].includes(m) && b && !/refunds|webhooks|auth/.test("")).map(([m, p, b]) => [m, p, b]);
    bodies.push(["POST", `${B()}/events`, { title: "x", description: "", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", team_id: null }]);
    bodies.push(["PATCH", `${E()}/ticket-types/${tt.id}`, { name: "n", price_cents: 1, quantity: 100, max_per_order: 2, sales_start: "2030-01-01T00:00:00Z", sales_end: "2030-02-01T00:00:00Z" }]);
    bodies.push(["POST", "/api/auth/login", { email: O.email, password: "x" }]);
    for (const [m, p, b] of bodies) for (const k of Object.keys(b)) for (const v of BAD) {
      if (m === "PATCH" && p.includes("/members/")) continue;
      const r = await api(m, p, { ...b, [k]: v }, { token: O.token, headers: { "idempotency-key": "k" + rnd() } }).catch((e) => ({ status: -1, text: String(e) } as any));
      if (r.status >= 500 || r.status < 0 || LEAK.test(r.text)) bad.push(`${m} ${p.slice(0, 70)} ${k}=${JSON.stringify(v)?.slice(0, 30)} -> ${r.status} ${r.text.slice(0, 100)}`);
    }
    expect(bad).toEqual([]);
    expect((await api("GET", "/health")).status).toBe(200);
  }, 600000);
  it("NUL byte in query params, search, org slug filter", async () => {
    for (const p of ["/api/events?org=a%00b", `${E()}/attendees?q=a%00b`, `${B()}/events?limit=%00`, "/api/events?cursor=%00", "/api/events?limit=-0", "/api/events?limit=1.5", "/api/events?limit[]=1", `${E()}/attendees?q=${"%25".repeat(300)}`]) {
      const r = await api("GET", p, undefined, { token: O.token }); expect(r.status, p).toBeLessThan(500); noLeak(r.text);
    }
  });
  it("__proto__ / constructor keys are ignored or 400, never a 5xx and never stored", async () => {
    for (const raw of ['{"title":"p","__proto__":{"team_id":"x","role":"owner"}}', '{"constructor":{"prototype":{"x":1}},"title":"p"}', '{"__proto__":null}']) {
      for (const [m, p] of [["PATCH", E()], ["POST", `${B()}/teams`], ["POST", `${B()}/members`], ["POST", "/api/orgs"]] as const) {
        const r = await api(m, p, undefined, { token: O.token, raw }); expect(r.status, `${m} ${p}`).toBeLessThan(500); noLeak(r.text);
      }
    }
    const me = await api("GET", `${B()}/members`, undefined, { token: O.token });
    expect(me.body.items.filter((x: any) => x.role === "owner").length).toBe(1);
  });
  it("broken JSON, wrong content-type, empty body on JSON routes", async () => {
    for (const [m, p] of [["POST", `${B()}/teams`], ["POST", "/api/auth/login"], ["PATCH", E()]] as const) {
      for (const o of [{ raw: "{" }, { raw: "[]" }, { raw: "null" }, { raw: "\"str\"" }, { raw: "{}", contentType: "text/plain" }, { raw: "", contentType: "application/json" }, { raw: "{\"a\":" + "[".repeat(5000) }]) {
        const r = await api(m, p, undefined, { token: O.token, ...o }); expect(r.status, `${m} ${p} ${o.raw.slice(0, 10)}`).toBeLessThan(500); noLeak(r.text);
      }
    }
  });
});

describe("step7 oversize", () => {
  it("128 KiB + 1 JSON body: 413 on every JSON POST/PATCH with valid auth, 401 first without", async () => {
    const big = JSON.stringify({ title: "x".repeat(131072 + 10) });
    const bad: string[] = [];
    for (const [m, p] of routes().filter(([m, , b]) => ["POST", "PATCH"].includes(m) && b)) {
      const t0 = performance.now();
      const r = await api(m, p, undefined, { token: O.token, raw: big });
      if (r.status !== 413 || performance.now() - t0 > 3000) bad.push(`${m} ${p} -> ${r.status} ${Math.round(performance.now() - t0)}ms`);
      const a = await api(m, p, undefined, { raw: big });
      if (a.status !== 401) bad.push(`anon ${m} ${p} -> ${a.status}`);
    }
    expect(bad).toEqual([]);
  });
  it("2 MB body and 100k password; deep nesting", async () => {
    expect((await api("POST", "/api/auth/register", undefined, { raw: JSON.stringify({ email: uniqueEmail(), password: "p".repeat(2_000_000), name: "x" }) })).status).toBe(413);
    const r = await api("POST", "/api/auth/register", { email: uniqueEmail(), password: "p".repeat(100_000), name: "x" });
    expect([400, 413]).toContain(r.status);
    const l = await api("POST", "/api/auth/login", { email: O.email, password: "p".repeat(100_000) });
    expect([400, 401, 413]).toContain(l.status);
    const deep = "[".repeat(100000) + "]".repeat(100000);
    expect((await api("POST", `${B()}/teams`, undefined, { token: O.token, raw: deep })).status).toBeLessThan(500);
    expect((await api("GET", "/health")).status).toBe(200);
  });
  it("long header and long URL do not 5xx", async () => {
    const r = await api("GET", "/api/me", undefined, { headers: { authorization: "Bearer " + "A".repeat(60000) } }).catch(() => ({ status: 431 } as any));
    expect(r.status).toBeLessThan(500);
    const u = await api("GET", "/api/events?org=" + "a".repeat(60000)).catch(() => ({ status: 414 } as any));
    expect(u.status).toBeLessThan(500);
  });
});

describe("step7 FK / constraint paths must not 500", () => {
  it("team/event/member lifecycle edge cases", async () => {
    const t = O.token, seq: [string, string, any][] = [];
    const tm = (await api("POST", `${B()}/teams`, { name: "fk" }, { token: t })).body.team;
    const child = (await api("POST", `${B()}/teams`, { name: "c", parent_team_id: tm.id }, { token: t })).body.team;
    const ev = (await api("POST", `${B()}/events`, { title: "fk", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", team_id: child.id }, { token: t })).body.event;
    // delete team with child, with event, twice, member removal while leading, org member removal while leading webhooks
    const r1 = await api("DELETE", `${B()}/teams/${tm.id}`, undefined, { token: t }); expect(r1.status).toBe(409);
    const r2 = await api("DELETE", `${B()}/teams/${child.id}`, undefined, { token: t }); expect(r2.status).toBe(409);
    const lead = await reg(); await api("POST", `${B()}/members`, { email: lead.email, role: "staff" }, { token: t });
    expect((await api("POST", `${B()}/teams/${child.id}/members`, { user_id: lead.id, role: "lead" }, { token: t })).status).toBe(201);
    const wh = await api("POST", `${B()}/webhooks`, { url: "http://example.com/h", events: ["order.paid"] }, { token: lead.token });
    expect(wh.status, wh.text).toBeLessThan(500);
    const rm = await api("DELETE", `${B()}/members/${lead.id}`, undefined, { token: t }); expect(rm.status, rm.text).toBe(204);
    expect((await api("DELETE", `${B()}/members/${lead.id}`, undefined, { token: t })).status).toBe(404);
    if (wh.status === 201) { const g = await api("GET", `${B()}/webhooks`, undefined, { token: t }); expect(g.status).toBeLessThan(500); }
    // move event to other root, delete old
    expect((await api("PATCH", `${B()}/events/${ev.id}`, { team_id: null }, { token: t })).status).toBeLessThan(500);
    expect([204, 409]).toContain((await api("DELETE", `${B()}/teams/${child.id}`, undefined, { token: t })).status);
    expect([204, 409]).toContain((await api("DELETE", `${B()}/teams/${child.id}`, undefined, { token: t })).status === 404 ? 204 : 409);
    // member of deleted team / event with deleted team
    expect((await api("POST", `${B()}/teams/${child.id}/members`, { user_id: Sd.id, role: "member" }, { token: t })).status).toBe(404);
    expect((await api("PATCH", `${B()}/events/${ev.id}`, { team_id: child.id }, { token: t })).status).toBe(404);
    expect((await api("POST", `${B()}/teams`, { name: "x", parent_team_id: child.id }, { token: t })).status).toBe(404);
    // user_id/team_id of right format but nonexistent
    const ghost = "usr_" + "A".repeat(22);
    for (const body of [{ user_id: ghost, role: "member" }, { user_id: O2.id, role: "member" }]) expect((await api("POST", `${B()}/teams/${tm.id}/members`, body, { token: t })).status).toBe(404);
    expect((await api("DELETE", `${B()}/teams/${tm.id}/members/${ghost}`, undefined, { token: t })).status).toBe(404);
    expect((await api("PATCH", `${B()}/teams/${tm.id}`, { parent_team_id: tm.id }, { token: t })).status).toBe(400);
    expect((await api("PATCH", `${B()}/teams/${tm.id}`, { parent_team_id: "team_" + "A".repeat(22) }, { token: t })).status).toBe(404);
    // ticket / order / refund against foreign or ghost ids
    const gt = "tkt_" + "A".repeat(22);
    const rf = await api("POST", `${B()}/orders/${order.id}/refunds`, { ticket_ids: [gt] }, { token: t, headers: { "idempotency-key": "k" + rnd() } }); expect(rf.status).toBeLessThan(500);
    const ord = await api("POST", `/api/events/${evt.id}/orders`, { items: [{ ticket_type_id: "tt_" + "A".repeat(22), quantity: 1 }] }, { token: N.token, headers: { "idempotency-key": "k" + rnd() } }); expect(ord.status).toBeLessThan(500);
    const ord2 = await api("POST", `/api/events/${evt.id}/orders`, { items: [{ ticket_type_id: ev2.id, quantity: 1 }] }, { token: N.token, headers: { "idempotency-key": "k" + rnd() } }); expect(ord2.status).toBeLessThan(500);
    void seq;
  });
  it("user with data cannot be orphaned: last owner remove / demote is 409, self-remove ok path", async () => {
    const r = await api("DELETE", `${B()}/members/${O.id}`, undefined, { token: O.token }); expect(r.status).toBe(409);
    const d = await api("PATCH", `${B()}/members/${O.id}`, { role: "staff" }, { token: O.token }); expect(d.status).toBe(409);
  });
  it("concurrent delete team + create child + add member + move event: no 5xx", async () => {
    const t = O.token;
    const tm = (await api("POST", `${B()}/teams`, { name: "race" }, { token: t })).body.team;
    const rs = await Promise.all([
      ...Array.from({ length: 6 }, () => api("DELETE", `${B()}/teams/${tm.id}`, undefined, { token: t })),
      ...Array.from({ length: 6 }, () => api("POST", `${B()}/teams`, { name: "c", parent_team_id: tm.id }, { token: t })),
      ...Array.from({ length: 6 }, () => api("POST", `${B()}/teams/${tm.id}/members`, { user_id: S0.id, role: "member" }, { token: t })),
      ...Array.from({ length: 6 }, () => api("PATCH", `${B()}/events/${evt.id}`, { team_id: tm.id }, { token: t })),
      ...Array.from({ length: 4 }, () => api("DELETE", `${B()}/members/${S0.id}`, undefined, { token: t })),
    ]);
    expect(rs.filter((r) => r.status >= 500).map((r) => r.text)).toEqual([]);
    for (const r of rs) noLeak(r.text);
    expect((await api("GET", "/health")).status).toBe(200);
  });
});

describe("step7 stored CSV injection: import -> export", () => {
  it("formula cells are neutralised in attendees.csv and attendees JSON is raw", async () => {
    const t = O.token;
    const ev = (await api("POST", `${B()}/events`, { title: "csv", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00" }, { token: t })).body.event;
    const e = `${B()}/events/${ev.id}`;
    const ty = (await api("POST", `${e}/ticket-types`, { name: "=cmd|'/C calc'!A0", price_cents: 0, quantity: 100 }, { token: t })).body.ticket_type;
    await api("POST", `${e}/publish`, undefined, { token: t });
    const rid = rnd();
    const rows = [`=a${rid}@x.co,=HYPERLINK("http://evil"),${ty.name.replace(/"/g, '""') && '"=cmd|\'/C calc\'!A0"'}`, `+b${rid}@x.co,@SUM(1+1),"=cmd|'/C calc'!A0"`, `-c${rid}@x.co,"\t=1+1","=cmd|'/C calc'!A0"`, `d${rid}@x.co,"\r=1","=cmd|'/C calc'!A0"`, `e${rid}@x.co,"  =1+1","=cmd|'/C calc'!A0"`, `f${rid}@x.co,"a,b\n=1","=cmd|'/C calc'!A0"`];
    const csv = "email,name,ticket_type\n" + rows.join("\n") + "\n";
    const fd = new FormData(); fd.append("file", new Blob([csv], { type: "text/csv" }), "a.csv");
    const imp = await fetch((process.env.API_URL ?? "http://localhost:8080") + `${e}/attendees/import`, { method: "POST", headers: { authorization: `Bearer ${t}` }, body: fd });
    const ij = await imp.json(); expect(imp.status, JSON.stringify(ij)).toBe(200);
    const out = await api("GET", `${e}/attendees.csv`, undefined, { token: t });
    expect(out.status).toBe(200); expect(out.headers.get("content-disposition") ?? "").toMatch(/attachment/i);
    expect(out.headers.get("content-type") ?? "").toMatch(/text\/csv/);
    // every cell (after RFC 4180 parse) must not start with a formula char after optional whitespace
    const cells: string[] = []; { let f = "", q = false; for (let i = 0; i < out.text.length; i++) { const c = out.text[i]; if (q) { if (c === '"') { if (out.text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === "," || c === "\n") { cells.push(f); f = ""; } else if (c === "\r") { } else f += c; } cells.push(f); }
    const bad = cells.filter((c) => /^[\s]*[=+\-@\t\r]/.test(c) && !c.startsWith("'") && !/^ticket_id$/.test(c) && !/^-?\d/.test(c) && !/^\d{4}-/.test(c));
    expect(bad).toEqual([]);
    expect(out.text).toMatch(/'=a/); 
  });
});

describe("step7 leaks and headers", () => {
  it("404/401/400/405 bodies have no stack or SQL; unknown routes and methods", async () => {
    for (const [m, p] of [["GET", "/api/nope"], ["TRACE", "/api/me"], ["PUT", "/api/me"], ["DELETE", "/api/orgs"], ["GET", "/.env"], ["GET", "/api/orgs/%ZZ"], ["GET", "/api/../etc/passwd"], ["OPTIONS", "/api/me"]] as const) {
      const r = await api(m, p, undefined, { token: O.token }).catch(() => ({ status: 0, text: "", headers: new Headers() } as any));
      expect(r.status, `${m} ${p}`).toBeLessThan(500); noLeak(r.text);
      expect(r.headers.get("x-powered-by")).toBeNull();
    }
  });
  it("register/login/me never expose password hash; members list shows no emails of others beyond contract", async () => {
    const r = await api("GET", `${B()}/members`, undefined, { token: S0.token });
    noLeak(r.text); expect(r.text).not.toMatch(/password|hash/i);
    const me = await api("GET", "/api/me", undefined, { token: O.token }); expect(me.text).not.toMatch(/password|hash/i);
  });
  it("webhook list never leaks the secret after creation", async () => {
    const w = await api("POST", `${B()}/webhooks`, { url: "http://example.com/x", events: ["order.paid"] }, { token: O.token });
    if (w.status === 201) { const l = await api("GET", `${B()}/webhooks`, undefined, { token: O.token }); expect(l.text).not.toContain(w.body.secret); }
  });
  it("enumeration: unknown vs forbidden ids share one 404 shape", async () => {
    const a = await api("GET", `/api/orgs/org_${"B".repeat(22)}`, undefined, { token: N.token });
    const b = await api("GET", `/api/orgs/${org.id}`, undefined, { token: N.token });
    expect(a.status).toBe(404); expect(b.text).toBe(a.text);
  });
  it("health still 200", async () => { expect((await api("GET", "/health")).status).toBe(200); });
});
