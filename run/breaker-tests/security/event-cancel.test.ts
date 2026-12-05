import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { api, uniqueEmail, parallel } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|memberships|\$argon2|password_hash|at \S+ \(/i);
const regU = async () => { const email = uniqueEmail("c"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const key = () => "k" + Math.random().toString(36).slice(2);
const DB = process.env.DB_CONTAINER ?? `${process.env.DC_PROJECT ?? "s7b"}-db-1`;
const sql = (q: string): string | null => { try { return execFileSync("docker", ["exec", DB, "psql", "-U", "postgres", "-d", "app", "-Atc", q], { encoding: "utf8" }); } catch { return null; } };
let A: any, B: any, C: any, S: any, org: any, org2: any;
const mkEvent = async (o: any, tok: string, price = 500) => {
  const ev = (await api("POST", `/api/orgs/${o.id}/events`, { title: "T", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00" }, { token: tok })).body.event;
  const tt = (await api("POST", `/api/orgs/${o.id}/events/${ev.id}/ticket-types`, { name: "GA", price_cents: price, quantity: 100 }, { token: tok })).body.ticket_type;
  await api("POST", `/api/orgs/${o.id}/events/${ev.id}/publish`, undefined, { token: tok });
  return { ev, tt };
};
const buy = async (ev: any, tt: any, pay: boolean, token = B.token) => {
  const o = (await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 2 }] }, { token, headers: { "idempotency-key": key() } })).body.order;
  if (!pay) return { order: o, tickets: [] as any[] };
  const p = await api("POST", `/api/orders/${o.id}/pay`, { card_number: "4242424242424242" }, { token });
  return { order: p.body.order, tickets: p.body.tickets as any[] };
};
const cancel = (oid: string, eid: string, token: string | undefined, body?: any) => api("POST", `/api/orgs/${oid}/events/${eid}/cancel`, body, { token });

beforeAll(async () => {
  [A, B, C, S] = await Promise.all([regU(), regU(), regU(), regU()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A.token })).body.org;
  org2 = (await api("POST", "/api/orgs", { name: "C", slug: slug() }, { token: C.token })).body.org;
  await api("POST", `/api/orgs/${org.id}/members`, { email: S.email, role: "staff" }, { token: A.token });
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("event cancel authz", () => {
  it("other org owner / non-member / buyer / anon / staff; nothing changes", async () => {
    const { ev, tt } = await mkEvent(org, A.token); const { order } = await buy(ev, tt, true);
    expect((await cancel(org2.id, ev.id, C.token)).status).toBe(404); // own org, foreign event
    expect((await cancel(org.id, ev.id, C.token)).status).toBe(404);
    expect((await cancel(org.id, ev.id, B.token)).status).toBe(404);
    expect((await cancel(org.id, ev.id, undefined)).status).toBe(401);
    expect((await cancel(org.id, ev.id, "garbage")).status).toBe(401);
    const st = await cancel(org.id, ev.id, S.token); expect(st.status).toBe(403); noLeak(st.text);
    expect((await api("GET", `/api/events/${ev.id}`)).status).toBe(200);
    expect((await api("GET", `/api/orders/${order.id}`, undefined, { token: B.token })).body.order.status).toBe("paid");
  });
  it("SQLi and long ids in path", async () => {
    for (const id of ["' OR '1'='1", "x'; DROP TABLE events;--", "%00", "a".repeat(15000), "a".repeat(65000)]) {
      const r = await cancel(org.id, encodeURIComponent(id), A.token); expect(r.status).toBe(404); noLeak(r.text);
      const r2 = await cancel(encodeURIComponent(id), "evt_x", A.token); expect(r2.status).toBe(404); noLeak(r2.text);
    }
    expect((await api("GET", "/health")).status).toBe(200);
  });
  it("mass assignment / odd bodies are ignored", async () => {
    const { ev } = await mkEvent(org, A.token);
    const r = await cancel(org.id, ev.id, A.token, { status: "published", org_id: org2.id, __proto__: { x: 1 }, id: "evt_zzz", refund: false });
    expect(r.status).toBe(200); expect(r.body.event.status).toBe("cancelled"); expect(r.body.event.id).toBe(ev.id);
    expect(JSON.stringify(r.body)).not.toContain(org2.id);
    const ev2 = (await mkEvent(org, A.token)).ev;
    const r2 = await cancel(org.id, ev2.id, A.token, [1, 2] as any); expect([200, 400]).toContain(r2.status);
  });
  it("second cancel 409; parallel cancels: exactly one 200", async () => {
    const { ev, tt } = await mkEvent(org, A.token); await buy(ev, tt, true);
    const rs = await parallel(15, () => cancel(org.id, ev.id, A.token));
    expect(rs.filter(r => r.status === 200).length).toBe(1);
    expect(rs.filter(r => r.status === 409).length).toBe(14);
    expect(rs.every(r => [200, 409].includes(r.status))).toBe(true);
    const again = await cancel(org.id, ev.id, A.token); expect(again.status).toBe(409); expect(again.body.error?.code ?? again.body.code).toBe("event_cancelled");
  });
});

describe("event cancel vs refunds / pay", () => {
  it("refund after cancel is rejected; no second ledger refund", async () => {
    const { ev, tt } = await mkEvent(org, A.token); const { order, tickets } = await buy(ev, tt, true);
    expect((await cancel(org.id, ev.id, A.token)).status).toBe(200);
    const led = (await api("GET", `/api/orgs/${org.id}/ledger`, undefined, { token: A.token })).body.summary;
    const r = await api("POST", `/api/orgs/${org.id}/orders/${order.id}/refunds`, { ticket_ids: tickets.map(t => t.id) }, { token: A.token, headers: { "idempotency-key": key() } });
    expect(r.status).toBe(409); expect(["already_refunded", "invalid_order_state"]).toContain(r.body.error?.code ?? r.body.code);
    const led2 = (await api("GET", `/api/orgs/${org.id}/ledger`, undefined, { token: A.token })).body.summary;
    expect(led2).toEqual(led);
    expect(led.refunded_cents).toBeGreaterThanOrEqual(1000);
  });
  it("pay / cancel of pending order after event cancel: 409, never double effects", async () => {
    const { ev, tt } = await mkEvent(org, A.token); const { order } = await buy(ev, tt, false);
    await cancel(org.id, ev.id, A.token);
    const p = await api("POST", `/api/orders/${order.id}/pay`, { card_number: "4242424242424242" }, { token: B.token });
    expect(p.status).toBe(409);
    const c = await api("POST", `/api/orders/${order.id}/cancel`, undefined, { token: B.token }); expect(c.status).toBe(409);
  });
  it("parallel pay + refund + cancel: ledger consistent, no 5xx", async () => {
    const { ev, tt } = await mkEvent(org, A.token);
    const paidO = await buy(ev, tt, true); const pend = await buy(ev, tt, false);
    const rs = await Promise.all([
      cancel(org.id, ev.id, A.token),
      api("POST", `/api/orgs/${org.id}/orders/${paidO.order.id}/refunds`, { ticket_ids: paidO.tickets.map(t => t.id) }, { token: A.token, headers: { "idempotency-key": key() } }),
      api("POST", `/api/orders/${pend.order.id}/pay`, { card_number: "4242424242424242" }, { token: B.token }),
    ]);
    expect(rs.every(r => r.status < 500)).toBe(true);
    const o1 = (await api("GET", `/api/orders/${paidO.order.id}`, undefined, { token: B.token })).body;
    expect(o1.order.status).toBe("refunded");
    const s = (await api("GET", `/api/orgs/${org.id}/ledger`, undefined, { token: A.token })).body.summary;
    expect(s.net_cents).toBe(s.gross_cents - s.refunded_cents);
  });
});

describe("event cancel webhook payloads (SQL)", () => {
  it("only own-org data, no ticket codes, no foreign ids", async () => {
    if (sql("select 1") === null) { console.warn("NOT RUN: no docker/psql access"); expect(sql("select 1")).not.toBeNull(); return; }
    const { ev, tt } = await mkEvent(org, A.token); const { tickets } = await buy(ev, tt, true);
    const other = await mkEvent(org2, C.token); const ob = await buy(other.ev, other.tt, true);
    await api("POST", `/api/orgs/${org.id}/webhooks`, { url: "http://example.com/h", events: ["order.refunded", "event.cancelled"] }, { token: A.token });
    expect((await cancel(org.id, ev.id, A.token)).status).toBe(200);
    const rows = sql(`select org_id||'|'||type||'|'||payload::text from webhook_events where payload::text like '%${ev.id}%' or org_id='${org.id}' order by 1`) ?? "";
    expect(rows).toContain("event.cancelled");
    for (const line of rows.split("\n").filter(Boolean)) {
      expect(line.startsWith(org.id + "|")).toBe(true);
      for (const t of [...tickets, ...ob.tickets]) expect(line).not.toContain(t.code);
      expect(line).not.toContain(org2.id); expect(line).not.toContain(other.ev.id); expect(line).not.toContain(C.email);
      expect(line).not.toMatch(/"code"\s*:/);
    }
    expect((rows.match(/\|event\.cancelled\|/g) ?? []).length).toBeGreaterThanOrEqual(1);
    const cnt = (sql(`select count(*) from webhook_events where type='event.cancelled' and payload::text like '%${ev.id}%'`) ?? "").trim();
    expect(cnt).toBe("1");
    const ocnt = (sql(`select count(*) from webhook_events where type='order.refunded' and payload::text like '%${ev.id}%'`) ?? "").trim();
    expect(Number(ocnt)).toBeLessThanOrEqual(1);
  });
});
