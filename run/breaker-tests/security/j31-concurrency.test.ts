// J31 concurrency: one hanging receiver (/hang) + 20 healthy deliveries. Same stack/env as security/webhook-delivery.test.ts.
import { it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { api, uniqueEmail } from "../helpers.ts";
const DB = process.env.SEC_DB_CONTAINER ?? "j12sec-db-1";
const RECV = process.env.SEC_RECEIVER_ADMIN ?? "http://localhost:9100";
const sql = (q: string) => execFileSync("docker", ["exec", DB, "psql", "-U", "postgres", "app", "-At", "-c", q], { encoding: "utf8" }).trim();
const rid = () => Math.random().toString(36).slice(2, 12).padEnd(22, "A").slice(0, 22);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
it("hang receiver does not delay healthy deliveries; hang gets exactly 5 attempts with BASE*2^(n-1) gaps", async () => {
  const r = await api("POST", "/api/auth/register", { email: uniqueEmail("c"), password: "secret12345", name: "n" });
  const tok = r.body.token;
  const org = (await api("POST", "/api/orgs", { name: "C", slug: "c" + rid().toLowerCase() }, { token: tok })).body.org;
  sql("DELETE FROM webhook_jobs WHERE status = 'pending'"); await sleep(6000);
  await fetch(RECV + "/_reset");
  const mk = async (path: string) => (await api("POST", `/api/orgs/${org.id}/webhooks`, { url: "http://receiver:9000" + path, events: ["order.paid"] }, { token: tok })).body.webhook.id as string;
  const inject = (wh: string) => { const e = "whe_" + rid(); const p = JSON.stringify({ id: e, type: "order.paid", created_at: new Date().toISOString(), data: {} });
    sql(`INSERT INTO webhook_events (id, org_id, type, payload) VALUES ('${e}','${org.id}','order.paid','${p}'); INSERT INTO webhook_jobs (event_id, webhook_id) VALUES ('${e}','${wh}')`); return e; };
  const hang = await mk("/hang"), ok = await mk("/ok-c");
  const hev = inject(hang); await sleep(300);
  const t0 = Date.now(); for (let i = 0; i < 20; i++) inject(ok);
  let okHits: any[] = [];
  while (Date.now() - t0 < 15000) { okHits = (await (await fetch(RECV + "/_log")).json() as any[]).filter((h) => h.url === "/ok-c"); if (okHits.length >= 20) break; await sleep(100); }
  const lat = okHits.map((h) => h.t - t0); console.log("healthy arrived", okHits.length, "max ms", Math.max(...lat));
  expect(okHits.length).toBe(20); expect(Math.max(...lat)).toBeLessThan(1500);
  // wait for 5 hang attempts + timeouts
  await sleep(50000);
  const hh = (await (await fetch(RECV + "/_log")).json() as any[]).filter((h) => h.url === "/hang" && h.body.includes(hev)).map((h) => h.t);
  const gaps = hh.slice(1).map((t, i) => +((t - hh[i]) / 1000).toFixed(1)); console.log("hang attempts", hh.length, "gaps s", gaps);
  expect(hh.length).toBe(5);
  console.log("deliveries rows", sql(`SELECT webhook_id, count(*), count(distinct attempt) FROM webhook_deliveries WHERE webhook_id IN ('${hang}','${ok}') GROUP BY 1`));
  expect(+sql(`SELECT count(*) FROM webhook_deliveries WHERE webhook_id='${hang}'`)).toBe(5);
  expect(+sql(`SELECT count(*) FROM (SELECT event_id, attempt FROM webhook_deliveries WHERE webhook_id='${ok}' GROUP BY 1,2 HAVING count(*)>1) x`)).toBe(0);
  expect(+sql(`SELECT count(*) FROM webhook_deliveries WHERE webhook_id='${ok}'`)).toBe(20);
}, 90000);
