import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";

const PW = "secret12345";
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("e"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const mkOrg = async (u: { token: string }, s = slug()) => (await api("POST", "/api/orgs", { name: "Org", slug: s }, { token: u.token })).body.org;
const staffOf = async (o: any, owner: any) => { const s = await user(); await api("POST", `/api/orgs/${o.id}/members`, { email: s.email, role: "staff" }, { token: owner.token }); return s; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const mkEv = (o: any, u: any, b: any = {}) => api("POST", `/api/orgs/${o.id}/events`, { ...EV, ...b }, { token: u.token });
const TT = { name: "GA", price_cents: 1000, quantity: 10 };
const mkTt = (o: any, e: any, u: any, b: any = {}) => api("POST", `/api/orgs/${o.id}/events/${e}/ticket-types`, { ...TT, ...b }, { token: u.token });
async function setup() { const u = await user(); const o = await mkOrg(u); const e = (await mkEv(o, u)).body.event; return { u, o, e }; }
const MAXI = Number.MAX_SAFE_INTEGER;

describe("events create + shape", () => {
  it("201 draft, exact fields, defaults, seconds rule", async () => {
    const u = await user(); const o = await mkOrg(u);
    const r = await mkEv(o, u, { description: undefined, starts_at_local: "2031-06-01T10:00:30", ends_at_local: "2031-06-01T12:00:00" });
    expect(r.status).toBe(201);
    const e = r.body.event;
    expect(Object.keys(e).sort()).toEqual(["cover_url","created_at","description","ends_at","ends_at_local","id","org_id","starts_at","starts_at_local","status","tax_rate_bps","team_id","timezone","title","updated_at"]);
    expect(e.id).toMatch(/^evt_[A-Za-z0-9_-]{22}$/);
    expect(e.status).toBe("draft"); expect(e.description).toBe(""); expect(e.cover_url).toBeNull(); expect(e.team_id).toBeNull();
    expect(e.starts_at_local).toBe("2031-06-01T10:00:30"); expect(e.ends_at_local).toBe("2031-06-01T12:00");
    expect(e.starts_at).toBe("2031-06-01T10:00:30.000Z"); expect(e.org_id).toBe(o.id);
  });
  it("validation 400", async () => {
    const u = await user(); const o = await mkOrg(u);
    const bad: any[] = [{ title: "" }, { title: "t".repeat(201) }, { title: 5 }, { title: null }, { title: "a\u0000b" }, { description: "d".repeat(5001) }, { description: 5 },
      { timezone: "Mars/Base" }, { timezone: "" }, { timezone: 5 }, { starts_at_local: "2031-06-01" }, { starts_at_local: "2031-06-01T10:00Z" }, { starts_at_local: "2031-06-01T10:00+02:00" },
      { starts_at_local: "2031-13-01T10:00" }, { starts_at_local: "2031-02-30T10:00" }, { starts_at_local: "2031-06-01T25:00" }, { starts_at_local: 5 }, { ends_at_local: "garbage" },
      { ends_at_local: "2031-06-01T10:00" }, { ends_at_local: "2031-06-01T09:00" }, { starts_at_local: undefined }, { ends_at_local: undefined }, { timezone: undefined }, { title: undefined }];
    for (const b of bad) { const r = await mkEv(o, u, b); expectError(r, 400); }
    expect((await mkEv(o, u, { title: "t".repeat(200), description: "d".repeat(5000) })).status).toBe(201);
    expectError(await api("POST", `/api/orgs/${o.id}/events`, undefined, { token: u.token, raw: "{bad" }), 400, "validation_error");
    expectError(await api("POST", `/api/orgs/${o.id}/events`, [] as any, { token: u.token }), 400, "validation_error");
  });
  it("description 5000 emoji chars boundary (chars not bytes)", async () => {
    const u = await user(); const o = await mkOrg(u);
    expect((await mkEv(o, u, { description: "é".repeat(5000) })).status).toBe(201);
    expectError(await mkEv(o, u, { description: "é".repeat(5001) }), 400, "validation_error");
  });
  it("body status/org_id/id injection ignored", async () => {
    const u = await user(); const o = await mkOrg(u);
    const r = await mkEv(o, u, { status: "published", id: "evt_x", org_id: "org_x", cover_url: "x" });
    expect(r.body.event.status).toBe("draft"); expect(r.body.event.org_id).toBe(o.id); expect(r.body.event.id).not.toBe("evt_x");
  });
});

describe("DST", () => {
  const cases: [string, string, string | null][] = [
    ["America/New_York", "2027-03-14T02:30", null], ["America/New_York", "2027-03-14T02:00", null], ["America/New_York", "2027-03-14T03:00", "2027-03-14T07:00:00.000Z"],
    ["America/New_York", "2027-11-07T01:30", "2027-11-07T05:30:00.000Z"], ["America/New_York", "2027-11-07T02:00", "2027-11-07T07:00:00.000Z"],
    ["Europe/London", "2027-03-28T01:30", null], ["Europe/London", "2027-10-31T01:30", "2027-10-31T00:30:00.000Z"],
    ["Europe/Berlin", "2027-03-28T02:30", null], ["Europe/Berlin", "2027-10-31T02:30", "2027-10-31T00:30:00.000Z"],
    ["Australia/Sydney", "2027-10-03T02:30", null], ["Australia/Sydney", "2027-04-04T02:30", "2027-04-03T15:30:00.000Z"],
    ["Australia/Lord_Howe", "2027-10-03T02:15", null], ["Australia/Lord_Howe", "2027-04-04T01:45", "2027-04-03T14:45:00.000Z"],
    ["Asia/Kolkata", "2031-01-01T10:00", "2031-01-01T04:30:00.000Z"], ["UTC", "2031-01-01T10:00", "2031-01-01T10:00:00.000Z"],
    ["Pacific/Auckland", "2027-09-26T02:30", null], ["America/Sao_Paulo", "2031-01-01T10:00", "2031-01-01T13:00:00.000Z"],
  ];
  it.each(cases)("%s %s", async (tz, local, utc) => {
    const u = await user(); const o = await mkOrg(u);
    const end = "2032-01-01T00:00";
    const r = await mkEv(o, u, { timezone: tz, starts_at_local: local, ends_at_local: end });
    if (utc === null) expectError(r, 400, "invalid_local_time");
    else { expect(r.status).toBe(201); expect(r.body.event.starts_at).toBe(utc); expect(r.body.event.starts_at_local).toBe(local); }
  });
  it("gap on ends_at_local too; PATCH into gap 400; PATCH tz re-validates stored local", async () => {
    const u = await user(); const o = await mkOrg(u);
    expectError(await mkEv(o, u, { timezone: "America/New_York", starts_at_local: "2027-03-13T10:00", ends_at_local: "2027-03-14T02:30" }), 400, "invalid_local_time");
    const e = (await mkEv(o, u, { timezone: "UTC", starts_at_local: "2027-03-14T02:30", ends_at_local: "2027-03-14T05:00" })).body.event;
    expectError(await api("PATCH", `/api/orgs/${o.id}/events/${e.id}`, { timezone: "America/New_York" }, { token: u.token }), 400, "invalid_local_time");
    expectError(await api("PATCH", `/api/orgs/${o.id}/events/${e.id}`, { starts_at_local: "2027-03-14T06:00" }, { token: u.token }), 400);
  });
});

describe("events patch/publish/cancel", () => {
  it("patch 200, recomputes utc, unknown fields ignored, empty body ok", async () => {
    const { u, o, e } = await setup();
    const r = await api("PATCH", `/api/orgs/${o.id}/events/${e.id}`, { title: "New", timezone: "Asia/Kolkata", status: "cancelled" }, { token: u.token });
    expect(r.status).toBe(200); expect(r.body.event.title).toBe("New"); expect(r.body.event.status).toBe("draft");
    expect(r.body.event.starts_at).toBe("2031-06-01T04:30:00.000Z");
    expect((await api("PATCH", `/api/orgs/${o.id}/events/${e.id}`, {}, { token: u.token })).status).toBe(200);
    expectError(await api("PATCH", `/api/orgs/${o.id}/events/${e.id}`, { title: "" }, { token: u.token }), 400, "validation_error");
    expectError(await api("PATCH", `/api/orgs/${o.id}/events/${e.id}`, { ends_at_local: "2031-06-01T09:00" }, { token: u.token }), 400);
  });
  it("publish needs ticket types; idempotent", async () => {
    const { u, o, e } = await setup();
    const base = `/api/orgs/${o.id}/events/${e.id}`;
    expectError(await api("POST", `${base}/publish`, undefined, { token: u.token }), 409, "no_ticket_types");
    const tt = (await mkTt(o, e.id, u)).body.ticket_type;
    const p = await api("POST", `${base}/publish`, undefined, { token: u.token });
    expect(p.status).toBe(200); expect(p.body.event.status).toBe("published");
    const p2 = await api("POST", `${base}/publish`, undefined, { token: u.token });
    expect(p2.status).toBe(200); expect(p2.body.event.updated_at).toBe(p.body.event.updated_at);
    expect((await api("PATCH", base, { title: "x" }, { token: u.token })).status).toBe(200);
    expect((await api("GET", `/api/events/${e.id}`)).status).toBe(200);
    void tt; // cancel (R46) is job J13: cancelled-state cases NOT RUN here
  });
  it("parallel publish: all 200, no 5xx", async () => {
    const { u, o, e } = await setup(); await mkTt(o, e.id, u);
    const base = `/api/orgs/${o.id}/events/${e.id}`;
    const rs = await parallel(10, (i) => api("POST", `${base}/publish`, undefined, { token: u.token }));
    for (const r of rs) expect(r.status).toBeLessThan(500);
    for (const r of rs) { expect(r.status).toBe(200); expect(r.body.event.status).toBe("published"); }
  });
});

describe("ticket types", () => {
  it("201 shape, defaults, remaining=quantity, sales nulls, offset normalised", async () => {
    const { u, o, e } = await setup();
    const r = await mkTt(o, e.id, u); expect(r.status).toBe(201);
    const t = r.body.ticket_type;
    expect(Object.keys(t).sort()).toEqual(["created_at","event_id","fee_cents","id","max_per_order","name","price_cents","quantity","remaining","sales_end","sales_start","seated"]);
    expect(t.id).toMatch(/^tt_[A-Za-z0-9_-]{22}$/);
    expect(t.max_per_order).toBe(10); expect(t.remaining).toBe(10); expect(t.sales_start).toBeNull(); expect(t.sales_end).toBeNull();
    const r2 = await mkTt(o, e.id, u, { sales_start: "2030-01-01T10:00:00+02:00", sales_end: "2030-01-02T00:00:00Z" });
    expect(r2.body.ticket_type.sales_start).toBe("2030-01-01T08:00:00.000Z");
  });
  it("boundaries ok", async () => {
    const { u, o, e } = await setup();
    for (const b of [{ price_cents: 0 }, { price_cents: 100000000 }, { quantity: 1000000 }, { quantity: 1 }, { max_per_order: 1 }, { max_per_order: 1000 }, { name: "n".repeat(200) }])
      expect((await mkTt(o, e.id, u, b)).status).toBe(201);
  });
  it("invalid values 400 (integers only, overflow, floats, strings)", async () => {
    const { u, o, e } = await setup();
    const bad: any[] = [{ price_cents: -1 }, { price_cents: 100000001 }, { price_cents: 1.5 }, { price_cents: 1.0000000001 }, { price_cents: "100" }, { price_cents: null }, { price_cents: MAXI }, { price_cents: MAXI + 1 }, { price_cents: 1e300 },
      { quantity: 0 }, { quantity: 1000001 }, { quantity: 1.5 }, { quantity: "5" }, { quantity: -1 }, { quantity: MAXI }, { quantity: 2 ** 63 }, { quantity: true },
      { max_per_order: 0 }, { max_per_order: 1001 }, { max_per_order: 2.5 }, { max_per_order: "3" }, { name: "" }, { name: "n".repeat(201) }, { name: 5 }, { name: "a\u0000b" },
      { sales_start: "2030-01-01" }, { sales_start: "garbage" }, { sales_start: 5 }, { sales_start: "2030-01-01T10:00:00" }, { sales_end: "2030-01-01T10:00:00" },
      { sales_start: "2030-01-02T00:00:00Z", sales_end: "2030-01-01T00:00:00Z" }, { sales_start: "2030-01-01T00:00:00Z", sales_end: "2030-01-01T00:00:00Z" },
      { price_cents: undefined }, { quantity: undefined }, { name: undefined }];
    for (const b of bad) expectError(await mkTt(o, e.id, u, b), 400);
    const raw = `{"name":"x","price_cents":1,"quantity":99999999999999999999999}`;
    expectError(await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, undefined, { token: u.token, raw }), 400);
    const raw2 = `{"name":"x","price_cents":1e2,"quantity":5}`;
    const r = await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, undefined, { token: u.token, raw: raw2 });
    expect(r.status === 400 || (r.status === 201 && Number.isInteger(r.body.ticket_type.price_cents))).toBe(true);
    expect(r.status).toBeLessThan(500);
  });
  it("patch: partial, quantity_below_sold n/a at 0 sold, validation, remaining tracks quantity", async () => {
    const { u, o, e } = await setup();
    const t = (await mkTt(o, e.id, u)).body.ticket_type;
    const url = `/api/orgs/${o.id}/events/${e.id}/ticket-types/${t.id}`;
    const r = await api("PATCH", url, { quantity: 25, price_cents: 0 }, { token: u.token });
    expect(r.status).toBe(200); expect(r.body.ticket_type.quantity).toBe(25); expect(r.body.ticket_type.remaining).toBe(25); expect(r.body.ticket_type.name).toBe("GA");
    for (const b of [{ quantity: 0 }, { quantity: 1.5 }, { price_cents: MAXI }, { max_per_order: 0 }, { sales_start: "x" }]) expectError(await api("PATCH", url, b, { token: u.token }), 400);
    expectError(await api("PATCH", url, { sales_start: "2030-01-02T00:00:00Z", sales_end: "2030-01-01T00:00:00Z" }, { token: u.token }), 400);
    await api("PATCH", url, { sales_start: "2030-01-01T00:00:00Z", sales_end: "2030-02-01T00:00:00Z" }, { token: u.token });
    expectError(await api("PATCH", url, { sales_end: "2029-01-01T00:00:00Z" }, { token: u.token }), 400);
  });
  it("tt of another event 404 on patch; get event lists tts", async () => {
    const { u, o, e } = await setup(); const e2 = (await mkEv(o, u)).body.event;
    const t = (await mkTt(o, e.id, u)).body.ticket_type;
    expectError(await api("PATCH", `/api/orgs/${o.id}/events/${e2.id}/ticket-types/${t.id}`, { name: "x" }, { token: u.token }), 404, "not_found");
    const g = await api("GET", `/api/orgs/${o.id}/events/${e.id}`, undefined, { token: u.token });
    expect(g.status).toBe(200); expect(g.body.ticket_types.map((x: any) => x.id)).toEqual([t.id]);
  });
});

describe("public events", () => {
  it("lists only published, org filter, unknown slug empty, no auth needed, Authorization ignored", async () => {
    const u = await user(); const s = slug(); const o = await mkOrg(u, s);
    const draft = (await mkEv(o, u)).body.event; const pub = (await mkEv(o, u)).body.event;
    for (const e of [pub]) { await mkTt(o, e.id, u); await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token }); }
    const l = await api("GET", `/api/events?org=${s}`);
    expect(l.status).toBe(200); expect(l.body.items.map((x: any) => x.id)).toEqual([pub.id]); expect(l.body.next_cursor).toBeNull();
    expect((await api("GET", `/api/events?org=${s}`, undefined, { token: "garbage" })).status).toBe(200);
    const e0 = await api("GET", `/api/events?org=${slug()}`); expect(e0.status).toBe(200); expect(e0.body.items).toEqual([]);
    for (const id of [draft.id, "evt_AAAAAAAAAAAAAAAAAAAAAA", "zzz", "a.b"]) expectError(await api("GET", `/api/events/${id}`), 404, "not_found");
    const g = await api("GET", `/api/events/${pub.id}`);
    expect(g.status).toBe(200); expect(g.body.ticket_types.length).toBe(1);
    expect(Object.keys(g.body.event).sort()).toContain("title");
    const t = g.body.ticket_types[0]; expect(t.remaining).toBe(10);
    expect(JSON.stringify(g.body)).not.toMatch(/owner|email|password|token_hash/i);
  });
  it("public list pagination + 400s; cursor scope", async () => {
    const u = await user(); const s = slug(); const o = await mkOrg(u, s);
    for (let i = 0; i < 3; i++) { const e = (await mkEv(o, u)).body.event; await mkTt(o, e.id, u); await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token }); }
    for (const q of ["limit=0", "limit=-1", "limit=abc", "limit=", "limit=1&limit=2", "cursor=garbage", "limit=1.5"]) expectError(await api("GET", `/api/events?org=${s}&${q}`), 400, "validation_error");
    const seen: string[] = []; let cur: string | null = null;
    for (let i = 0; i < 5; i++) { const r: any = await api("GET", `/api/events?org=${s}&limit=1${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`); seen.push(...r.body.items.map((x: any) => x.id)); cur = r.body.next_cursor; if (!cur) break; }
    expect(new Set(seen).size).toBe(3);
    const p1 = await api("GET", `/api/events?org=${s}&limit=1`);
    expectError(await api("GET", `/api/events?org=${slug()}&limit=1&cursor=${encodeURIComponent(p1.body.next_cursor)}`), 400, "validation_error");
    expectError(await api("GET", `/api/orgs/${o.id}/events?cursor=${encodeURIComponent(p1.body.next_cursor)}`, undefined, { token: u.token }), 400, "validation_error");
    expect((await api("GET", `/api/events?org=${s}&limit=1000`)).body.items.length).toBe(3);
  });
  it("org list shows all statuses, with pagination 400", async () => {
    const { u, o, e } = await setup();
    const l = await api("GET", `/api/orgs/${o.id}/events`, undefined, { token: u.token });
    expect(l.body.items.map((x: any) => x.id)).toEqual([e.id]); expect(e.status).toBe("draft");
    expectError(await api("GET", `/api/orgs/${o.id}/events?limit=0`, undefined, { token: u.token }), 400, "validation_error");
  });
});

describe("authz / tenancy / check order", () => {
  it("401 on all authed routes, before 404", async () => {
    const { o, e } = await setup(); const b = `/api/orgs/${o.id}/events`;
    for (const [m, p] of [["POST", b], ["GET", b], ["GET", `${b}/${e.id}`], ["PATCH", `${b}/${e.id}`], ["POST", `${b}/${e.id}/publish`], ["POST", `${b}/${e.id}/ticket-types`], ["PATCH", `${b}/${e.id}/ticket-types/tt_x`], ["GET", `/api/orgs/org_x/events/evt_x`]])
      expectError(await api(m, p, m === "GET" ? undefined : {}), 401, "unauthenticated");
  });
  it("non-member / other-tenant 404 everywhere, even with invalid body", async () => {
    const { u, o, e } = await setup(); const x = await user(); const t = (await mkTt(o, e.id, u)).body.ticket_type; const b = `/api/orgs/${o.id}/events`;
    const o2 = await mkOrg(x); const e2 = (await mkEv(o2, x)).body.event;
    const tk = { token: x.token };
    for (const [m, p, body] of [["POST", b, {}], ["POST", b, EV], ["GET", b], ["GET", `${b}/${e.id}`], ["PATCH", `${b}/${e.id}`, { title: "" }], ["POST", `${b}/${e.id}/publish`], ["POST", `${b}/${e.id}/ticket-types`, {}], ["PATCH", `${b}/${e.id}/ticket-types/${t.id}`, { quantity: -1 }],
      ["GET", `/api/orgs/${o2.id}/events/${e.id}`], ["PATCH", `/api/orgs/${o2.id}/events/${e.id}`, { title: "x" }], ["POST", `/api/orgs/${o2.id}/events/${e.id}/publish`], ["POST", `/api/orgs/${o2.id}/events/${e.id}/ticket-types`, TT], ["PATCH", `/api/orgs/${o2.id}/events/${e2.id}/ticket-types/${t.id}`, { name: "q" }]] as any[])
      expectError(await api(m, p, body, tk), 404, "not_found");
    expect((await api("GET", `${b}/${e.id}`, undefined, { token: u.token })).body.event.title).toBe("Ev");
    expect((await api("GET", `/api/orgs/${o.id}/events/${e.id}`, undefined, { token: u.token })).body.ticket_types[0].name).toBe("GA");
    // unknown event in own org with bad body: 404 before 400
    expectError(await api("PATCH", `/api/orgs/${o2.id}/events/evt_AAAAAAAAAAAAAAAAAAAAAA`, { title: "" }, tk), 404, "not_found");
    expectError(await api("POST", `/api/orgs/${o2.id}/events/evt_AAAAAAAAAAAAAAAAAAAAAA/ticket-types`, {}, tk), 404, "not_found");
  });
  it("staff: create/patch/publish/tt ok; staff can read", async () => {
    const { u, o, e } = await setup(); const s = await staffOf(o, u); const tk = { token: s.token }; const b = `/api/orgs/${o.id}/events`;
    const e2 = await api("POST", b, EV, tk); expect(e2.status).toBe(201);
    expect((await api("POST", `${b}/${e.id}/ticket-types`, TT, tk)).status).toBe(201);
    expect((await api("PATCH", `${b}/${e.id}`, { title: "S" }, tk)).status).toBe(200);
    expect((await api("POST", `${b}/${e.id}/publish`, undefined, tk)).status).toBe(200);
    expect((await api("GET", b, undefined, tk)).status).toBe(200);
    // staff cancel 403 (R46) is job J13: NOT RUN
  });
  it("removed staff loses access (404)", async () => {
    const { u, o, e } = await setup(); const s = await staffOf(o, u);
    await api("DELETE", `/api/orgs/${o.id}/members/${s.id}`, undefined, { token: u.token });
    expectError(await api("GET", `/api/orgs/${o.id}/events/${e.id}`, undefined, { token: s.token }), 404, "not_found");
  });
  it("sqli / odd ids in path never 5xx", async () => {
    const { u, o } = await setup();
    for (const id of ["'; DROP TABLE events;--", "%00", "a".repeat(5000), "evt_%27", "..%2f.."]) {
      const r = await api("GET", `/api/orgs/${o.id}/events/${id}`, undefined, { token: u.token }); expect(r.status).toBeLessThan(500);
    }
    const r = await api("GET", `/api/events?org=${encodeURIComponent("' OR 1=1--")}`); expect(r.status).toBe(200); expect(r.body.items).toEqual([]);
    expect((await api("GET", `/api/events?org=a&org=b`)).status).toBeLessThan(500);
  });
});
