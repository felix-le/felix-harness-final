// J17b security: 404-first scoping on event-scoped routes. Events get team_id via SQL on the j17b db
// (event create/update team_id is J17a, not on this branch). DB container: J17B_DB (default j17b-db-1).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { api, uniqueEmail } from "../helpers.ts";

const PW = "secret12345";
const DB = process.env.J17B_DB ?? `${process.env.DC_PROJECT ?? "s7b"}-db-1`;
const sql = (q: string) => execFileSync("docker", ["exec", "-i", DB, "psql", "-U", "postgres", "-d", "app", "-qAt"], { encoding: "utf8", input: q });
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|\$argon2|password_hash|at \S+ \(/i);
const reg = async () => { const email = uniqueEmail("es"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string, id: r.body.user?.id as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
let O: any, M: any, N: any, L: any, BUY: any, org: any;
let tA: any, tB: any;
let evB: any, evA: any, evN: any, ttB: any, ordB: any, codeB: string, ordA: any, codeA: string;
const E = (p = "") => `/api/orgs/${org.id}/events${p}`;
const ev = async (team: string | null) => {
  const e = (await api("POST", E(), { title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" }, { token: O.token })).body.event;
  const tt = (await api("POST", E(`/${e.id}/ticket-types`), { name: "GA", price_cents: 100, quantity: 50 }, { token: O.token })).body.ticket_type;
  expect((await api("POST", E(`/${e.id}/publish`), undefined, { token: O.token })).status).toBe(200);
  if (team) sql(`UPDATE events SET team_id='${team}' WHERE id='${e.id}'`);
  return { e, tt };
};
const buy = async (e: any, tt: any) => {
  const c = await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 1 }] }, { token: BUY.token, headers: { "idempotency-key": "k" + Math.random() } });
  const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: BUY.token });
  expect(p.status).toBe(200);
  return { order: p.body.order, code: p.body.tickets[0].code as string };
};
const team = async (name: string) => (await api("POST", `/api/orgs/${org.id}/teams`, { name }, { token: O.token })).body.team;
const addM = (t: any, u: any, role: string) => api("POST", `/api/orgs/${org.id}/teams/${t.id}/members`, { user_id: u.id, role }, { token: O.token });
const ghost = "evt_AAAAAAAAAAAAAAAAAAAAAA";

beforeAll(async () => {
  [O, M, N, L, BUY] = await Promise.all([reg(), reg(), reg(), reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: O.token })).body.org;
  for (const u of [M, N, L]) expect((await api("POST", `/api/orgs/${org.id}/members`, { email: u.email, role: "staff" }, { token: O.token })).status).toBe(201);
  tA = await team("A"); tB = await team("B");
  expect((await addM(tA, M, "member")).status).toBe(201);
  expect((await addM(tB, L, "lead")).status).toBe(201);
  const b = await ev(tB.id), a = await ev(tA.id), n = await ev(null);
  evB = b.e; ttB = b.tt; evA = a.e; evN = n.e;
  expect(sql(`SELECT team_id FROM events WHERE id='${evB.id}'`).trim()).toBe(tB.id);
  const ob = await buy(evB, ttB); ordB = ob.order; codeB = ob.code;
  const oa = await buy(evA, a.tt); ordA = oa.order; codeA = oa.code;
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

const mp = (name: string, content: string | Uint8Array, filename = "f.csv", type = "text/csv") => { const f = new FormData(); f.append(name, new Blob([content as any], { type }), filename); return f; };
const raw = async (method: string, path: string, token: string, init: { body?: any; headers?: Record<string, string> } = {}) => {
  const r = await fetch((process.env.API_URL ?? "http://localhost:8080") + path, { method, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) }, body: init.body });
  const text = await r.text(); let body: any; try { body = JSON.parse(text); } catch {}
  return { status: r.status, text, body, headers: r.headers };
};
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe("J17b: 404-vs-403 oracle on event-scoped routes (uncovered == missing, any body)", () => {
  const cases: [string, string, (id: string) => string, () => any, string?][] = [
    ["POST ticket-types valid", "POST", id => E(`/${id}/ticket-types`), () => ({ name: "GA", price_cents: 1, quantity: 1 })],
    ["POST ticket-types malformed", "POST", id => E(`/${id}/ticket-types`), () => ({ name: 5, price_cents: "x", quantity: null })],
    ["POST ticket-types empty", "POST", id => E(`/${id}/ticket-types`), () => ({})],
    ["PATCH ticket-types malformed", "PATCH", id => E(`/${id}/ticket-types/tt_AAAAAAAAAAAAAAAAAAAAAA`), () => ({ quantity: -1 })],
    ["PATCH ticket-types real tt", "PATCH", id => E(`/${id}/ticket-types/${ttB.id}`), () => ({ name: "x" })],
    ["GET attendees", "GET", id => E(`/${id}/attendees`), () => undefined],
    ["GET attendees ?q=", "GET", id => E(`/${id}/attendees?q=a`), () => undefined],
    ["GET attendees bad q", "GET", id => E(`/${id}/attendees?q=${"a".repeat(300)}`), () => undefined],
    ["GET attendees bad limit", "GET", id => E(`/${id}/attendees?limit=abc`), () => undefined],
    ["GET attendees.csv", "GET", id => E(`/${id}/attendees.csv`), () => undefined],
    ["POST check-in valid code", "POST", id => E(`/${id}/check-in`), () => ({ code: codeB })],
    ["POST check-in empty body", "POST", id => E(`/${id}/check-in`), () => ({})],
    ["POST check-in bad type", "POST", id => E(`/${id}/check-in`), () => ({ code: 5 })],
    ["POST check-in NUL", "POST", id => E(`/${id}/check-in`), () => ({ code: "a\u0000b" })],
    ["POST import json (not multipart)", "POST", id => E(`/${id}/attendees/import`), () => ({ x: 1 })],
    ["POST event cancel", "POST", id => E(`/${id}/cancel`), () => undefined],
    ["GET orders by event", "GET", id => E(`/${id}/orders`), () => undefined],
  ];
  for (const [name, m, p, b] of cases) {
    it(`${name}: uncovered staff M gets exactly what a missing event gets`, async () => {
      const miss = await api(m, p(ghost), b(), { token: M.token });
      const r = await api(m, p(evB.id), b(), { token: M.token });
      expect(r.status, `${m} ${p("<ev>")}`).toBe(miss.status);
      expect(r.body).toEqual(miss.body);
      noLeak(r.text);
    });
  }
  for (const [name, p, mk] of [
    ["import multipart valid csv", (id: string) => E(`/${id}/attendees/import`), () => mp("file", "email,name,ticket_type\na@b.co,A,GA\n")],
    ["import multipart no file", (id: string) => E(`/${id}/attendees/import`), () => mp("other", "x")],
    ["import multipart bad utf8", (id: string) => E(`/${id}/attendees/import`), () => mp("file", Uint8Array.from([0xff, 0xfe, 0xfd]))],
    ["cover png", (id: string) => E(`/${id}/cover`), () => mp("file", PNG, "c.png", "image/png")],
    ["cover non-image", (id: string) => E(`/${id}/cover`), () => mp("file", "hello", "c.png", "image/png")],
    ["cover no file", (id: string) => E(`/${id}/cover`), () => mp("zzz", "x")],
  ] as const) {
    it(`${name}: PUT/POST uncovered == missing`, async () => {
      for (const m of ["POST", "PUT"]) {
        const miss = await raw(m, p(ghost), M.token, { body: mk() });
        const r = await raw(m, p(evB.id), M.token, { body: mk() });
        // the contract only defines one method per route; the other must also not differ between event states
        expect(r.status, `${m} ${name}`).toBe(miss.status);
        expect(r.body).toEqual(miss.body);
      }
    });
  }
  it("oversize multipart (>1 MiB import, >5 MiB cover) to uncovered event is 404, not 413/400", async () => {
    const big = "a".repeat(1_100_000);
    const miss = await raw("POST", E(`/${ghost}/attendees/import`), M.token, { body: mp("file", big) });
    const r = await raw("POST", E(`/${evB.id}/attendees/import`), M.token, { body: mp("file", big) });
    expect(r.status).toBe(miss.status);
    const big2 = new Uint8Array(5_300_000); big2.set(PNG);
    const miss2 = await raw("PUT", E(`/${ghost}/cover`), M.token, { body: mp("file", big2, "c.png", "image/png") });
    const r2 = await raw("PUT", E(`/${evB.id}/cover`), M.token, { body: mp("file", big2, "c.png", "image/png") });
    expect(r2.status).toBe(miss2.status);
  });
  it("no unauth/cross-org distinction either: non-member and covered-vs-uncovered all 404 on cancel", async () => {
    const X = await reg();
    expect((await api("POST", E(`/${evB.id}/cancel`), undefined, { token: X.token })).status).toBe(404);
  });
  it("covered staff keep 403 on owner-only cancel (not 404) and lead of B also 403 on B", async () => {
    expect((await api("POST", E(`/${evN.id}/cancel`), undefined, { token: M.token })).status).toBe(403);
    expect((await api("POST", E(`/${evB.id}/cancel`), undefined, { token: L.token })).status).toBe(403);
    // event cancel by non-owner must not have changed state
    expect((await api("GET", `/api/events/${evB.id}`)).status).toBe(200);
  });
});

describe("J17b: data leaks (CSV, attendee list, org order list, cursors)", () => {
  it("attendees / CSV for covered staff contain no rows of uncovered events; uncovered CSV has no body rows", async () => {
    const r = await api("GET", E(`/${evB.id}/attendees.csv`), undefined, { token: M.token });
    expect(r.status).toBe(404);
    expect(r.text).not.toContain("@");
    expect(r.headers.get("content-type") ?? "").not.toContain("csv");
    expect(r.headers.get("content-disposition")).toBeNull();
    const mine = await api("GET", E(`/${evA.id}/attendees.csv`), undefined, { token: M.token });
    expect(mine.status).toBe(200);
    expect(mine.text).toContain(codeA.slice(0, 0) + BUY.email);
    expect(mine.text.split("\n").filter(Boolean).length).toBe(2);
  });
  it("attendee list ?q= of buyer's email on uncovered event does not leak", async () => {
    const r = await api("GET", E(`/${evB.id}/attendees?q=${encodeURIComponent(BUY.email.slice(0, 5))}`), undefined, { token: M.token });
    expect(r.status).toBe(404); expect(r.text).not.toContain(BUY.email);
  });
  const walk = async (tok: string, path: (c: string | null) => string) => {
    const out: any[] = []; let cur: string | null = null;
    for (let i = 0; i < 30; i++) { const r: any = await api("GET", path(cur), undefined, { token: tok }); expect(r.status).toBe(200); out.push(...r.body.items); cur = r.body.next_cursor; if (!cur) break; }
    return out;
  };
  const OL = (c: string | null) => `/api/orgs/${org.id}/orders?limit=1${c ? "&cursor=" + encodeURIComponent(c) : ""}`;
  it("org orders list: M sees only A-subtree/none orders; L (lead of B) sees B; N (no team) sees all; owner all", async () => {
    const ids = (xs: any[]) => xs.map(x => x.id);
    const m = ids(await walk(M.token, OL)), l = ids(await walk(L.token, OL)), n = ids(await walk(N.token, OL)), o = ids(await walk(O.token, OL));
    expect(m).toContain(ordA.id); expect(m).not.toContain(ordB.id);
    expect(l).toContain(ordB.id); expect(l).not.toContain(ordA.id);
    expect(n).toEqual(expect.arrayContaining([ordA.id, ordB.id]));
    expect(o).toEqual(expect.arrayContaining([ordA.id, ordB.id]));
  });
  it("owner cursor replayed by staff M / L never reveals other roles' rows; no 500", async () => {
    const r1: any = await api("GET", OL(null), undefined, { token: O.token });
    const oc = r1.body.next_cursor;
    const seen = new Set<string>();
    for (const tok of [M.token, L.token]) {
      let cur: string | null = oc;
      for (let i = 0; i < 30 && cur; i++) {
        const r: any = await api("GET", OL(cur), undefined, { token: tok });
        expect([200, 400]).toContain(r.status);
        if (r.status !== 200) break;
        for (const x of r.body.items) if (tok === M.token) expect(x.id).not.toBe(ordB.id); else expect(x.id).not.toBe(ordA.id);
        cur = r.body.next_cursor;
      }
    }
    // M's cursor replayed by L, and a cursor from event-filtered ?limit
    const m1: any = await api("GET", OL(null), undefined, { token: M.token });
    if (m1.body.next_cursor) { const r = await api("GET", OL(m1.body.next_cursor), undefined, { token: L.token }); expect([200, 400]).toContain(r.status); if (r.status === 200) for (const x of r.body.items) expect(x.id).not.toBe(ordA.id); }
    void seen;
  });
  it("cursor tampering on org orders: 400 or filtered, never 500/leak", async () => {
    const r1: any = await api("GET", OL(null), undefined, { token: O.token });
    const c = r1.body.next_cursor as string;
    for (const bad of [c.slice(0, -2) + "zz", Buffer.from(JSON.stringify({ id: ordB.id })).toString("base64url"), "'; DROP TABLE orders;--", "a".repeat(5000), "\u0000"]) {
      const r = await api("GET", OL(bad), undefined, { token: M.token });
      expect(r.status).toBeLessThan(500); noLeak(r.text);
      if (r.status === 200) expect(r.body.items.map((x: any) => x.id)).not.toContain(ordB.id);
    }
  });
  it("orders list ?event_id-style filters (if ignored or honoured) never expose B to M", async () => {
    for (const q of [`event_id=${evB.id}`, `eventId=${evB.id}`, `status=paid&event=${evB.id}`, `team_id=${tB.id}`]) {
      const r = await api("GET", `/api/orgs/${org.id}/orders?${q}`, undefined, { token: M.token });
      expect(r.status).toBeLessThan(500);
      if (r.status === 200) expect(r.body.items.map((x: any) => x.id)).not.toContain(ordB.id);
    }
  });
  it("by-event orders route does not exist or is filtered", async () => {
    const r = await api("GET", E(`/${evB.id}/orders`), undefined, { token: M.token });
    expect([404]).toContain(r.status);
  });
});

describe("J17b: orders by id, pay/cancel, check-in with codes", () => {
  it("staff M reading order of uncovered event by id: 404 identical to unknown order", async () => {
    const miss = await api("GET", "/api/orders/ord_AAAAAAAAAAAAAAAAAAAAAA", undefined, { token: M.token });
    const r = await api("GET", `/api/orders/${ordB.id}`, undefined, { token: M.token });
    expect(r.status).toBe(404); expect(r.body).toEqual(miss.body); expect(r.text).not.toContain(BUY.email);
    expect((await api("GET", `/api/orders/${ordA.id}`, undefined, { token: M.token })).status).toBe(200);
    expect((await api("GET", `/api/orders/${ordB.id}`, undefined, { token: L.token })).status).toBe(200);
    expect((await api("GET", `/api/orders/${ordB.id}`, undefined, { token: N.token })).status).toBe(200);
    expect((await api("GET", `/api/orders/${ordB.id}`, undefined, { token: O.token })).status).toBe(200);
  });
  it("pay/cancel by non-buyer: uncovered staff 404, covered staff 403, buyer ok", async () => {
    const mk = async (e: any, tt: any) => (await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 1 }] }, { token: BUY.token, headers: { "idempotency-key": "p" + Math.random() } })).body.order;
    const o = await mk(evB, ttB);
    for (const act of ["pay", "cancel"]) {
      const body = act === "pay" ? { card_number: "4242424242424242" } : undefined;
      const miss = await api("POST", `/api/orders/ord_AAAAAAAAAAAAAAAAAAAAAA/${act}`, body, { token: M.token });
      const r = await api("POST", `/api/orders/${o.id}/${act}`, body, { token: M.token });
      expect(r.status).toBe(404); expect(r.body).toEqual(miss.body);
      // malformed body must not flip to 400 for uncovered
      const r2 = await api("POST", `/api/orders/${o.id}/${act}`, { card_number: 5 }, { token: M.token });
      expect(r2.status).toBe(404);
      expect((await api("POST", `/api/orders/${o.id}/${act}`, body, { token: L.token })).status).toBe(403);
      expect((await api("POST", `/api/orders/${o.id}/${act}`, body, { token: N.token })).status).toBe(403);
    }
    expect((await api("POST", `/api/orders/${o.id}/pay`, { card_number: "4242424242424242" }, { token: BUY.token })).status).toBe(200); // non-buyer attempts changed nothing
  });
  it("buyer access unaffected: own orders, tickets, event public, even if buyer is also uncovered staff", async () => {
    expect((await api("GET", `/api/orders/${ordB.id}`, undefined, { token: BUY.token })).status).toBe(200);
    const mo = await api("GET", "/api/me/orders", undefined, { token: BUY.token });
    expect(mo.body.items.map((x: any) => x.id)).toEqual(expect.arrayContaining([ordA.id, ordB.id]));
    const mt = await api("GET", "/api/me/tickets", undefined, { token: BUY.token });
    expect(mt.body.items.length).toBeGreaterThanOrEqual(2);
    expect((await api("GET", `/api/events/${evB.id}`)).status).toBe(200);
    // M buys on uncovered event B as a customer and still reads/pays it
    const c = await api("POST", `/api/events/${evB.id}/orders`, { items: [{ ticket_type_id: ttB.id, quantity: 1 }] }, { token: M.token, headers: { "idempotency-key": "mb" + Math.random() } });
    expect(c.status).toBe(201);
    expect((await api("GET", `/api/orders/${c.body.order.id}`, undefined, { token: M.token })).status).toBe(200);
    expect((await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: M.token })).status).toBe(200);
    expect((await api("GET", "/api/me/tickets", undefined, { token: M.token })).body.items.length).toBeGreaterThanOrEqual(1);
  });
  it("check-in: codes of uncovered event via covered event route -> 404; via uncovered route -> 404; covered ok", async () => {
    const miss = await api("POST", E(`/${evA.id}/check-in`), { code: "nope" + Math.random() }, { token: M.token });
    const cross = await api("POST", E(`/${evA.id}/check-in`), { code: codeB }, { token: M.token });
    expect(cross.status).toBe(404); expect(cross.body).toEqual(miss.body);
    const direct = await api("POST", E(`/${evB.id}/check-in`), { code: codeB }, { token: M.token });
    expect(direct.status).toBe(404);
    // N and L did not get side effects: ticket still valid
    const att = await api("GET", E(`/${evB.id}/attendees`), undefined, { token: O.token });
    expect(att.body.items.every((t: any) => !t.checked_in_at)).toBe(true);
    expect((await api("POST", E(`/${evA.id}/check-in`), { code: codeA }, { token: M.token })).status).toBe(200);
    expect((await api("POST", E(`/${evB.id}/check-in`), { code: codeB }, { token: L.token })).status).toBe(200);
  });
  it("write attempts by uncovered staff leave no trace (ticket types, cover, import)", async () => {
    const before = (await api("GET", E(`/${evB.id}`), undefined, { token: O.token })).body.ticket_types.length;
    await api("POST", E(`/${evB.id}/ticket-types`), { name: "HACK", price_cents: 1, quantity: 1 }, { token: M.token });
    await raw("PUT", E(`/${evB.id}/cover`), M.token, { body: mp("file", PNG, "c.png", "image/png") });
    await raw("POST", E(`/${evB.id}/attendees/import`), M.token, { body: mp("file", "email,name,ticket_type\nh@x.co,H,GA\n") });
    expect((await api("GET", E(`/${evB.id}`), undefined, { token: O.token })).body.ticket_types.length).toBe(before);
    expect((await api("GET", `/api/events/${evB.id}/cover`)).status).toBe(404);
    const att = await api("GET", E(`/${evB.id}/attendees?q=h@x.co`), undefined, { token: O.token });
    expect(att.body.items.length).toBe(0);
  });
  it("cover GET (public) unaffected by teams; covered PUT ok", async () => {
    const put = await raw("PUT", E(`/${evA.id}/cover`), M.token, { body: mp("file", PNG, "c.png", "image/png") });
    expect(put.status).toBe(200);
    expect((await api("GET", `/api/events/${evA.id}/cover`)).status).toBe(200);
  });
  it("team membership change takes effect immediately (no stale scope); removing last team gives all", async () => {
    const U = await reg();
    expect((await api("POST", `/api/orgs/${org.id}/members`, { email: U.email, role: "staff" }, { token: O.token })).status).toBe(201);
    expect((await api("GET", E(`/${evB.id}/attendees`), undefined, { token: U.token })).status).toBe(200);
    expect((await addM(tA, U, "member")).status).toBe(201);
    expect((await api("GET", E(`/${evB.id}/attendees`), undefined, { token: U.token })).status).toBe(404);
    expect((await api("DELETE", `/api/orgs/${org.id}/teams/${tA.id}/members/${U.id}`, undefined, { token: O.token })).status).toBe(204);
    expect((await api("GET", E(`/${evB.id}/attendees`), undefined, { token: U.token })).status).toBe(200);
  });
  it("SQL-ish ids and long ids in path stay 404 for staff in teams", async () => {
    for (const id of ["' OR 1=1--", "a".repeat(5000), "%00", "evt_" + "A".repeat(300)]) {
      for (const p of ["attendees", "attendees.csv", "check-in", "cancel", "ticket-types"]) {
        const r = await api(p === "check-in" || p === "cancel" || p === "ticket-types" ? "POST" : "GET", E(`/${encodeURIComponent(id)}/${p}`), p === "check-in" ? { code: "x" } : p === "ticket-types" ? { name: "a", price_cents: 1, quantity: 1 } : undefined, { token: M.token });
        expect(r.status, `${p} ${id.slice(0, 10)}`).toBe(404); noLeak(r.text);
      }
    }
  });
});
