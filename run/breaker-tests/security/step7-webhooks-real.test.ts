// Step 7: webhook X52/X54/X55 with REAL emits (order pay), not SQL-injected events.
// Needs: API with WEBHOOK_ALLOWED_HOSTS=receiver WEBHOOK_RETRY_BASE_SECONDS=1; a receiver alias "receiver" :9000
// (GET /_log, /_reset; /fail* -> 500; /flaky* -> 500 until 3rd hit) published at SEC_RECEIVER_ADMIN; DB container SEC_DB_CONTAINER.
import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { api, uniqueEmail } from "../helpers.ts";

const RECV = process.env.SEC_RECEIVER_ADMIN ?? "http://localhost:9177";
const DB = process.env.SEC_DB_CONTAINER ?? `${process.env.DC_PROJECT ?? "s7b"}-db-1`;
const sql = (q: string) => execFileSync("docker", ["exec", DB, "psql", "-U", "postgres", "app", "-At", "-c", q], { encoding: "utf8" }).trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rnd = () => Math.random().toString(36).slice(2, 10);
const log = async (): Promise<any[]> => (await (await fetch(RECV + "/_log")).json()) as any[];
const reg = async () => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail("w"), password: "secret12345", name: "n" }); return { token: r.body.token as string, id: r.body.user.id as string }; };

let O: any, buyer: any, org: any, evt: any, tt: any, B: string;
const hook = async (path: string, events: string[], tok = O.token) => {
  const r = await api("POST", `${B}/webhooks`, { url: `http://receiver:9000/${path}`, events }, { token: tok });
  expect(r.status, r.text).toBe(201); return r.body.webhook.id as string;
};
const buyAndPay = async () => {
  const o = await api("POST", `/api/events/${evt.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 1 }] }, { token: buyer.token, headers: { "idempotency-key": "k" + rnd() } });
  expect(o.status, o.text).toBe(201);
  const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: buyer.token });
  expect(p.status, p.text).toBe(200); return { order: o.body.order, tickets: p.body.tickets };
};
const deliveries = async (id: string) => { const r = await api("GET", `${B}/webhooks/${id}/deliveries`, undefined, { token: O.token }); return (r.body.items ?? r.body) as any[]; };

beforeAll(async () => {
  [O, buyer] = await Promise.all([reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "W", slug: "w" + rnd() }, { token: O.token })).body.org; B = `/api/orgs/${org.id}`;
  evt = (await api("POST", `${B}/events`, { title: "E", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00" }, { token: O.token })).body.event;
  tt = (await api("POST", `${B}/events/${evt.id}/ticket-types`, { name: "GA", price_cents: 500, quantity: 1000 }, { token: O.token })).body.ticket_type;
  await api("POST", `${B}/events/${evt.id}/publish`, undefined, { token: O.token });
  await fetch(RECV + "/_reset");
});

describe("X52 retries on a real order.paid emit", () => {
  it("always-500 receiver: exactly 5 attempts, same event id, gaps ~1,2,4,8 s", async () => {
    const myPath = "fail-" + rnd(); const w = await hook(myPath, ["order.paid"]); const path = (await api("GET", `${B}/webhooks`, undefined, { token: O.token })).body;
    await buyAndPay();
    await sleep(22000);
    const d = await deliveries(w);
    expect(d.length).toBe(5);
    expect(d.map((x) => x.attempt)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(d.map((x) => x.event_id)).size).toBe(1);
    expect(d.every((x) => x.status_code === 500)).toBe(true);
    const hits = (await log()).filter((h) => h.url.startsWith("/" + myPath));
    expect(hits.length).toBe(5); expect(new Set(hits.map((h) => JSON.parse(h.body).id)).size).toBe(1);
    const gaps = hits.slice(1).map((h, i) => (h.t - hits[i].t) / 1000);
    [1, 2, 4, 8].forEach((g, i) => expect(Math.abs(gaps[i] - g), `gaps ${gaps}`).toBeLessThan(1.2));
    expect(path).toBeTruthy();
  }, 40000);
  it("succeeds on try 3: exactly 3 rows, then stops", async () => {
    const w = await hook("flaky-" + rnd(), ["order.paid"]);
    await buyAndPay(); await sleep(9000);
    const d = await deliveries(w);
    expect(d.map((x) => x.status_code)).toEqual([500, 500, 200]);
  }, 30000);
});

describe("X54 one POST per attempt under parallel emits", () => {
  it("20 parallel pays: each (event, attempt) hits the receiver exactly once", async () => {
    await fetch(RECV + "/_reset");
    const w = await hook("ok-" + rnd(), ["order.paid"]);
    const orders = await Promise.all(Array.from({ length: 20 }, () => api("POST", `/api/events/${evt.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 1 }] }, { token: buyer.token, headers: { "idempotency-key": "k" + rnd() } })));
    await Promise.all(orders.map((o) => api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: buyer.token })));
    await sleep(8000);
    const hits = (await log()).filter((h) => h.url.startsWith("/ok-"));
    const ids = hits.map((h) => JSON.parse(h.body).id);
    expect(hits.length).toBe(20); expect(new Set(ids).size).toBe(20);
    expect((await deliveries(w)).length).toBe(20);
    expect(sql(`select count(*) from (select event_id, webhook_id from webhook_jobs group by 1,2 having count(*)>1) x`)).toBe("0");
  }, 60000);
  it("worker restart mid-retry: attempts still <= 5 per event, same id", async () => {
    await fetch(RECV + "/_reset");
    const w = await hook("fail-r" + rnd(), ["order.paid"]);
    await buyAndPay(); await sleep(1500);
    execFileSync("docker", ["restart", process.env.SEC_API_CONTAINER ?? "s7sec-api-1"]); 
    for (let i = 0; i < 30; i++) { try { if ((await fetch(API() + "/health")).ok) break; } catch {} await sleep(1000); }
    await sleep(25000);
    const hits = (await log()).filter((h) => h.url.startsWith("/fail-r"));
    expect(hits.length).toBeLessThanOrEqual(5); expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(new Set(hits.map((h) => JSON.parse(h.body).id)).size).toBe(1);
    expect((await deliveries(w)).length).toBeLessThanOrEqual(5);
  }, 90000);
});
const API = () => process.env.API_URL ?? "http://localhost:8080";

describe("X55 subscription scoping on real emits", () => {
  it("ticket.checked_in-only hook gets no order.paid; hook created after action gets nothing earlier; deleted hook gets nothing", async () => {
    await fetch(RECV + "/_reset");
    const only = await hook("only-" + rnd(), ["ticket.checked_in"]);
    const first = await buyAndPay();
    const late = await hook("late-" + rnd(), ["order.paid"]);
    const del = await hook("del-" + rnd(), ["order.paid"]);
    expect((await api("DELETE", `${B}/webhooks/${del}`, undefined, { token: O.token })).status).toBe(204);
    await buyAndPay(); await sleep(5000);
    const h = await log();
    expect(h.filter((x) => x.url.startsWith("/only-") && JSON.parse(x.body).type === "order.paid")).toEqual([]);
    const lateHits = h.filter((x) => x.url.startsWith("/late-")).map((x) => JSON.parse(x.body));
    expect(lateHits.length).toBe(1); expect(JSON.stringify(lateHits[0])).not.toContain(first.order.id);
    expect(h.filter((x) => x.url.startsWith("/del-"))).toEqual([]);
    // check-in fires to the checked_in hook only, and without ticket code in payload
    const code = first.tickets[0].code;
    const ci = await api("POST", `${B}/events/${evt.id}/check-in`, { code }, { token: O.token }); expect(ci.status, ci.text).toBe(200);
    await sleep(3000);
    const h2 = (await log()).filter((x) => x.url.startsWith("/only-"));
    expect(h2.length).toBe(1); expect(h2[0].body).not.toContain(code);
    expect((await api("GET", "/health")).status).toBe(200);
  }, 40000);
});
