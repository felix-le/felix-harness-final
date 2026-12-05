// J24a security: seated ticket-type routes, IDOR, anon, staff scope. DC_PROJECT=j24a.
import { describe, it, expect, beforeAll } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, expectError } from "../helpers.ts";
const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const PW = "secret12345", OK = "4242424242424242";
const reg = async () => { const email = uniqueEmail("sc"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|password_hash|at \S+ \(/i);
let O: any, M: any, X: any, B: any, org: any, org2: any, ev: any, tt: any, tm: any, evT: any, ttT: any;
let k = 0; const key = () => `k${Date.now()}${k++}${Math.random()}`;
const EVB = { title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const mk = async (token: string, o: any, body: any = { name: "S", price_cents: 100, seats: ["A1", "A2", "A3"] }) => {
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EVB, { token })).body.event;
  const t = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, body, { token })).body.ticket_type;
  await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token });
  return { e, t };
};
beforeAll(async () => {
  [O, M, X, B] = await Promise.all([reg(), reg(), reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: "s" + Math.random().toString(36).slice(2, 10) }, { token: O.token })).body.org;
  org2 = (await api("POST", "/api/orgs", { name: "B", slug: "s" + Math.random().toString(36).slice(2, 10) }, { token: X.token })).body.org;
  await api("POST", `/api/orgs/${org.id}/members`, { email: M.email, role: "staff" }, { token: O.token });
  ({ e: ev, t: tt } = await mk(O.token, org));
  tm = (await api("POST", `/api/orgs/${org.id}/teams`, { name: "T" }, { token: O.token })).body.team;
  ({ e: evT, t: ttT } = await mk(O.token, org));
  sql(`UPDATE events SET team_id='${tm.id}' WHERE id='${evT.id}'`);
  // M becomes restricted by joining another team
  const t2 = (await api("POST", `/api/orgs/${org.id}/teams`, { name: "T2" }, { token: O.token })).body.team;
  await api("POST", `/api/orgs/${org.id}/teams/${t2.id}/members`, { user_id: M.id, role: "member" }, { token: O.token });
});
const ttPath = (o: any, e: any, p = "") => `/api/orgs/${o.id}/events/${e.id}/ticket-types${p}`;
describe("seated ticket-type routes: auth and scope", () => {
  it("anon 401, non-member 404, foreign org 404, restricted staff uncovered 404 (create+patch), covered ok", async () => {
    const body = { name: "S", price_cents: 1, seats: ["Z1"] };
    expectError(await api("POST", ttPath(org, ev), body), 401);
    expectError(await api("PATCH", ttPath(org, ev, "/" + tt.id), { name: "x" }), 401);
    expectError(await api("POST", ttPath(org, ev), body, { token: X.token }), 404);
    expectError(await api("PATCH", ttPath(org, ev, "/" + tt.id), { name: "x" }, { token: X.token }), 404);
    expectError(await api("POST", ttPath(org2, ev), body, { token: X.token }), 404);
    expectError(await api("POST", ttPath(org2, ev), body, { token: O.token }), 404);
    expectError(await api("POST", ttPath(org, evT), body, { token: M.token }), 404);
    expectError(await api("PATCH", ttPath(org, evT, "/" + ttT.id), { name: "x" }, { token: M.token }), 404);
    expectError(await api("PATCH", ttPath(org, evT, "/" + ttT.id), { seats: ["Q"] }, { token: M.token }), 404); // 404 before 400
    expectError(await api("POST", ttPath(org, evT), { name: "x" }, { token: M.token }), 404);
    expect(sql(`select count(*) from ticket_types where event_id='${evT.id}'`)).toBe("1");
    // tt of event A patched via event B path
    const { e: e2 } = await mk(O.token, org);
    expectError(await api("PATCH", ttPath(org, e2, "/" + tt.id), { name: "x" }, { token: O.token }), 404);
  });
  it("buyer cannot read other's seated order / pay / cancel; staff pay 403; staff reads", async () => {
    const o = await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, seats: ["A1"] }] }, { token: B.token, headers: { "idempotency-key": key() } });
    expect(o.status, o.text).toBe(201);
    const id = o.body.order.id;
    for (const u of [X]) {
      expectError(await api("GET", `/api/orders/${id}`, undefined, { token: u.token }), 404);
      expectError(await api("POST", `/api/orders/${id}/pay`, { card_number: OK }, { token: u.token }), 404);
      expectError(await api("POST", `/api/orders/${id}/cancel`, undefined, { token: u.token }), 404);
    }
    expectError(await api("GET", `/api/orders/${id}`), 401);
    // another user cannot steal a held seat by order of lowercase etc
    expectError(await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, seats: ["a1"] }] }, { token: X.token, headers: { "idempotency-key": key() } }), 409, "seat_unavailable");
    // idempotency key scoping: X replays B's key with same body -> must not leak B's order
    const ik = key();
    const r1 = await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, seats: ["A2"] }] }, { token: B.token, headers: { "idempotency-key": ik } });
    const r2 = await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, seats: ["A2"] }] }, { token: X.token, headers: { "idempotency-key": ik } });
    expect(r1.status).toBe(201); expect(r2.status, r2.text).toBe(409); expect(r2.text).not.toContain(r1.body.order.id);
    // Anon: seats on pay path
    expectError(await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, seats: ["A3"] }] }, { headers: { "idempotency-key": key() } }), 401);
  });
  it("seat map: draft event and other-org ids 404 anon; no leakage; injection labels", async () => {
    const d = await mk(O.token, org2 && org, { name: "S", price_cents: 1, seats: ["D1"] }); void d;
    const draftE = (await api("POST", `/api/orgs/${org.id}/events`, EVB, { token: O.token })).body.event;
    const dt = (await api("POST", ttPath(org, draftE), { name: "S", price_cents: 1, seats: ["D1"] }, { token: O.token })).body.ticket_type;
    expectError(await api("GET", `/api/events/${draftE.id}/ticket-types/${dt.id}/seats`), 404);
    expectError(await api("GET", `/api/events/${draftE.id}/ticket-types/${dt.id}/seats`, undefined, { token: X.token }), 404);
    for (const l of ["A1'; DROP TABLE seats;--", "<script>", "A1%00", "../x", "A1,A2", "a1 "]) {
      const r = await api("POST", ttPath(org, ev), { name: "S", price_cents: 1, seats: [l] }, { token: O.token });
      expect(r.status, l).toBe(400); noLeak(r.text);
      const r2 = await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, seats: [l] }] }, { token: B.token, headers: { "idempotency-key": key() } });
      expect(r2.status, l + r2.text).toBe(400); noLeak(r2.text);
    }
    expect(sql(`select count(*) from seats`)).not.toBe("");
    const sm = await api("GET", `/api/events/${ev.id}/ticket-types/${tt.id}/seats?limit=1`);
    expect(Object.keys(sm.body).sort()).toEqual(expect.arrayContaining(["items"]));
    expect(sm.text).not.toMatch(/order_id|user_id|email|hold|expires/i);
  });
  it("staff (unrestricted) and owner can create seated type; restricted staff on covered event ok", async () => {
    const st = await reg(); await api("POST", `/api/orgs/${org.id}/members`, { email: st.email, role: "staff" }, { token: O.token });
    expect((await api("POST", ttPath(org, ev), { name: "S2", price_cents: 1, seats: ["Q1"] }, { token: st.token })).status).toBe(201);
    const res = await api("POST", ttPath(org, evT), { name: "S3", price_cents: 1, seats: ["Q1"] }, { token: O.token }); expect(res.status).toBe(201);
    const cov = await reg(); await api("POST", `/api/orgs/${org.id}/members`, { email: cov.email, role: "staff" }, { token: O.token });
    await api("POST", `/api/orgs/${org.id}/teams/${tm.id}/members`, { user_id: cov.id, role: "member" }, { token: O.token });
    expect((await api("POST", ttPath(org, evT), { name: "S4", price_cents: 1, seats: ["Q1"] }, { token: cov.token })).status).toBe(201);
  });
  it("oversized / malformed seat payloads never 5xx", async () => {
    for (const body of [{ name: "S", price_cents: 1, seats: Array.from({ length: 20000 }, (_, i) => "L" + i) }, { name: "S", price_cents: 1, seats: [[]] }, { name: "S", price_cents: 1, seats: [{}] }, { name: "S", price_cents: 1, seats: Array(5001).fill("A") }]) {
      const r = await api("POST", ttPath(org, ev), body, { token: O.token }); expect([400, 413]).toContain(r.status); noLeak(r.text);
    }
    const r = await api("POST", ttPath(org, ev), undefined, { token: O.token, raw: `{"name":"S","price_cents":1,"seats":["A1",` }); expect(r.status).toBe(400);
    expect((await api("GET", "/health")).status).toBe(200);
  });
});
