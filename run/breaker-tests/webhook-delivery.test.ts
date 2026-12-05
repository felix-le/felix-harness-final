// Job 12 breaker tests (X48-X55). Needs a stack whose WEBHOOK_ALLOWED_HOSTS=host.docker.internal and
// WEBHOOK_RETRY_BASE_SECONDS=1, plus a receiver on the host. Run with:
//   J12_DELIVERY=1 J12_COMPOSE_DIR=<run dir> J12_PROJECT=j12b API_URL=http://localhost:8084 npm --prefix breaker-tests test -- webhook-delivery
// X49 uses rebind.brk-zz.example: a non-allow-listed NAME resolving to the private host-gateway IP where the receiver really listens (Docker Desktop alias).
// Events are seeded by SQL (no public emit route exists before J5/J13): that is a white-box seam, noted in the break file.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import { createHmac, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { api, uniqueEmail } from "./helpers.ts";

const ON = !!process.env.J12_DELIVERY;
const DIR = process.env.J12_COMPOSE_DIR ?? "";
const PROJECT = process.env.J12_PROJECT ?? "j12b";
const RPORT = Number(process.env.J12_RECV_PORT ?? 9777);
const BASE = Number(process.env.J12_BASE ?? 1);
const HOST = "host.docker.internal";
const rid = () => randomBytes(6).toString("hex");

function sql(q: string): string {
  return execFileSync("docker", ["compose", "-p", PROJECT, "exec", "-T", "db", "psql", "-U", "postgres", "app", "-At", "-c", q], { cwd: DIR }).toString().trim();
}
type Hit = { t: number; path: string; headers: http.IncomingHttpHeaders; raw: Buffer };
const hits: Hit[] = [];
let server: http.Server;
const hitsFor = (tok: string) => hits.filter((h) => h.path.includes(tok));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean | Promise<boolean>, ms: number, step = 200) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(step); }
  return false;
}

async function mkOrg() {
  const email = uniqueEmail("d");
  const r = await api("POST", "/api/auth/register", { email, password: "secret12345", name: "T" });
  const token = r.body.token as string;
  const org = (await api("POST", "/api/orgs", { name: "O", slug: "d-" + rid() }, { token })).body.org;
  return { token, org };
}
async function mkHook(o: { token: string; org: any }, path: string, events = ["event.cancelled"]) {
  const r = await api("POST", `/api/orgs/${o.org.id}/webhooks`, { url: `http://${HOST}:${RPORT}${path}`, events }, { token: o.token });
  expect(r.status).toBe(201);
  return { id: r.body.webhook.id as string, secret: r.body.secret as string };
}
let evSeq = 0;
function seedEvent(orgId: string, hookId: string, payload?: string): { id: string; payload: string } {
  const id = `whe_brk${rid()}${evSeq++}`;
  const p = payload ?? JSON.stringify({ id, type: "event.cancelled", created_at: new Date().toISOString(), data: { event: { id: "evt_x" } } });
  const lit = "$brk$" + p + "$brk$";
  sql(`INSERT INTO webhook_events (id, org_id, type, payload) VALUES ('${id}', '${orgId}', 'event.cancelled', ${lit}); INSERT INTO webhook_jobs (event_id, webhook_id) VALUES ('${id}', '${hookId}')`);
  return { id, payload: p };
}
const deliveries = async (o: { token: string; org: any }, hookId: string) =>
  (await api("GET", `/api/orgs/${o.org.id}/webhooks/${hookId}/deliveries`, undefined, { token: o.token })).body.items as any[];

describe.skipIf(!ON)("J12 webhook delivery (live receiver)", () => {
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const path = req.url ?? "";
        hits.push({ t: Date.now(), path, headers: req.headers, raw: Buffer.concat(chunks) });
        if (path.startsWith("/ok")) { res.writeHead(200); res.end("ok"); }
        else if (path.startsWith("/500")) { res.writeHead(500); res.end("no"); }
        else if (path.startsWith("/redirect")) { res.writeHead(302, { location: `http://${HOST}:${RPORT}/target-${path.slice(10)}` }); res.end(); }
        else if (path.startsWith("/slow")) { setTimeout(() => { try { res.writeHead(200); res.end("late"); } catch { /* closed */ } }, 9000); }
        else if (path.startsWith("/hold")) { setTimeout(() => { try { res.writeHead(200); res.end("ok"); } catch { /* closed */ } }, 4000); }
        else { res.writeHead(200); res.end(); }
      });
    });
    await new Promise<void>((r) => server.listen(RPORT, "0.0.0.0", r));
  });
  afterAll(() => { server?.close(); });

  it("X48 allow-listed host delivers: headers, JSON body, delivered row, attempt listed", async () => {
    const o = await mkOrg(); const tok = rid();
    const h = await mkHook(o, `/ok-${tok}`);
    const ev = seedEvent(o.org.id, h.id);
    expect(await until(() => hitsFor(tok).length >= 1, 8000)).toBe(true);
    const hit = hitsFor(tok)[0];
    expect(hit.headers["content-type"]).toContain("application/json");
    expect(JSON.parse(hit.raw.toString()).id).toBe(ev.id);
    expect(hit.raw.toString()).toBe(ev.payload);
    await sleep(1500);
    expect(hitsFor(tok).length).toBe(1);
    const d = await deliveries(o, h.id);
    expect(d.length).toBe(1);
    expect(Object.keys(d[0]).sort()).toEqual(["attempt", "created_at", "event_id", "id", "status_code", "type", "webhook_id"]);
    expect(d[0]).toMatchObject({ attempt: 1, status_code: 200, event_id: ev.id, webhook_id: h.id, type: "event.cancelled" });
    expect(sql(`SELECT status FROM webhook_jobs WHERE event_id='${ev.id}'`)).toBe("delivered");
  });

  it("X51 signature = HMAC(secret, ts.rawbody) over exact bytes; wrong secret / altered body fail", async () => {
    const o = await mkOrg(); const tok = rid();
    const h = await mkHook(o, `/ok-${tok}`);
    // whitespace + unicode that a JSON re-serialisation would change
    const id = `whe_brk${rid()}`;
    const payload = `{ "id" : "${id}",  "type":"event.cancelled", "created_at":"2031-01-01T00:00:00.000Z","data":{"event":{"title":"café ☃ 😀 \\u0041"}} }`;
    seedEvent(o.org.id, h.id, payload.replace(/"id" : "[^"]+"/, `"id" : "x"`));
    expect(await until(() => hitsFor(tok).length >= 1, 8000)).toBe(true);
    const hit = hitsFor(tok)[0];
    const ts = hit.headers["x-gatehouse-timestamp"] as string;
    expect(ts).toMatch(/^\d{9,11}$/);
    expect(Math.abs(Date.now() / 1000 - Number(ts))).toBeLessThan(30);
    const sig = hit.headers["x-gatehouse-signature"] as string;
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    const mac = (secret: string, t: string, body: Buffer) => "sha256=" + createHmac("sha256", secret).update(t + ".").update(body).digest("hex");
    expect(sig).toBe(mac(h.secret, ts, hit.raw));
    expect(sig).not.toBe(mac(h.secret + "x", ts, hit.raw));
    expect(sig).not.toBe(mac(h.secret, ts, Buffer.from(JSON.stringify(JSON.parse(hit.raw.toString())))));
    expect(sig).not.toBe(mac(h.secret, String(Number(ts) + 1), hit.raw));
  });

  it("X52 500s: exactly 5 attempts, gaps >= base*2^(n-1), none after the 5th, 5 rows listed oldest first", async () => {
    const o = await mkOrg(); const tok = rid();
    const h = await mkHook(o, `/500-${tok}`);
    const ev = seedEvent(o.org.id, h.id);
    expect(await until(() => hitsFor(tok).length >= 5, 40000)).toBe(true);
    await sleep(BASE * 16 * 1000 + 2000); // would be the 6th attempt after 16*base
    const hs = hitsFor(tok);
    expect(hs.length).toBe(5);
    for (let n = 1; n < 5; n++) {
      const gap = (hs[n].t - hs[n - 1].t) / 1000;
      expect(gap).toBeGreaterThanOrEqual(BASE * 2 ** (n - 1) - 0.15);
      expect(gap).toBeLessThan(BASE * 2 ** (n - 1) + 2.5);
    }
    const d = await deliveries(o, h.id);
    expect(d.map((x) => x.attempt)).toEqual([1, 2, 3, 4, 5]);
    expect(d.every((x) => x.status_code === 500)).toBe(true);
    expect(sql(`SELECT status || ':' || attempts FROM webhook_jobs WHERE event_id='${ev.id}'`)).toBe("failed:5");
  }, 90000);

  it("X50 redirect is a failure and is never followed", async () => {
    const o = await mkOrg(); const tok = rid();
    const h = await mkHook(o, `/redirect-${tok}`);
    seedEvent(o.org.id, h.id);
    expect(await until(() => hitsFor(tok).filter((x) => x.path.startsWith("/redirect")).length >= 2, 15000)).toBe(true);
    expect(hits.filter((x) => x.path.startsWith("/target-") && x.path.includes(tok)).length).toBe(0);
    const d = await deliveries(o, h.id);
    expect(d.length).toBeGreaterThanOrEqual(1);
    expect(d[0].status_code).toBe(302);
    expect(sql(`SELECT status FROM webhook_jobs WHERE webhook_id='${h.id}'`)).toBe("pending"); // retried, not delivered
  }, 40000);

  it("X53 slow receiver: attempt ends by the 5 s deadline, status_code null", async () => {
    const o = await mkOrg(); const tok = rid();
    const h = await mkHook(o, `/slow-${tok}`);
    seedEvent(o.org.id, h.id);
    expect(await until(() => hitsFor(tok).length >= 1, 8000)).toBe(true);
    const t0 = hitsFor(tok)[0].t;
    expect(await until(async () => (await deliveries(o, h.id)).length >= 1, 9000, 100)).toBe(true);
    const el = (Date.now() - t0) / 1000;
    expect(el).toBeGreaterThanOrEqual(4.5);
    expect(el).toBeLessThan(6.5); // 9 s receiver delay would be 9 s
    const d = await deliveries(o, h.id);
    expect(d[0].status_code).toBeNull();
    expect(d[0].attempt).toBe(1);
  }, 30000);

  it("X49/X54 connect-time guard: rows pointing at loopback / link-local / localhost that are NOT allow-listed are never connected", async () => {
    const o = await mkOrg(); const tok = rid();
    const ids: string[] = [];
    for (const host of [`rebind.brk-zz.example`, `127.0.0.1`, `localhost`, `[::1]`, `0.0.0.0`, `169.254.169.254`, `2130706433`, `0x7f.1`, `127.1`]) {
      const wid = (await mkHook(o, `/ok-${tok}`)).id;
      sql(`UPDATE webhooks SET url='http://${host}:${RPORT}/ok-${tok}' WHERE id='${wid}'`);
      seedEvent(o.org.id, wid); ids.push(wid);
    }
    await until(async () => { for (const w of ids) if ((await deliveries(o, w)).length < 1) return false; return true; }, 20000, 500);
    expect(hitsFor(tok).length).toBe(0);
    for (const wid of ids) {
      const d = await deliveries(o, wid);
      expect(d.length, wid).toBeGreaterThanOrEqual(1);
      expect(d[0].status_code).toBeNull();
    }
  }, 30000);

  it("X55 exactly-once under concurrency: 40 events, one webhook, each POSTed once", async () => {
    const o = await mkOrg(); const tok = rid();
    const h = await mkHook(o, `/ok-${tok}`);
    const evs = Array.from({ length: 40 }, () => seedEvent(o.org.id, h.id));
    expect(await until(() => hitsFor(tok).length >= 40, 30000)).toBe(true);
    await sleep(3000);
    const ids = hitsFor(tok).map((x) => JSON.parse(x.raw.toString()).id);
    expect(ids.length).toBe(40);
    expect(new Set(ids).size).toBe(40);
    expect(new Set(evs.map((e) => e.id))).toEqual(new Set(ids));
    expect(sql(`SELECT count(*) FROM webhook_deliveries WHERE webhook_id='${h.id}'`)).toBe("40");
  }, 60000);

  it("X55 restart mid-delivery: no duplicate while the lease holds; at most one retry afterwards; <=5 attempts", async () => {
    const o = await mkOrg(); const tok = rid();
    const h = await mkHook(o, `/hold-${tok}`);
    const ev = seedEvent(o.org.id, h.id);
    expect(await until(() => hitsFor(tok).length >= 1, 8000)).toBe(true);
    execFileSync("docker", ["compose", "-p", PROJECT, "restart", "-t", "1", "api"], { cwd: DIR });
    const tRestart = Date.now();
    expect(await until(async () => { try { return (await fetch(`${process.env.API_URL ?? "http://localhost:8080"}/health`)).ok; } catch { return false; } }, 40000, 500)).toBe(true);
    await sleep(8000); // lease is 15 s: still held
    expect(hitsFor(tok).length).toBe(1);
    expect(await until(() => ["delivered", "failed"].includes(sql(`SELECT status FROM webhook_jobs WHERE event_id='${ev.id}'`)), 40000, 500)).toBe(true);
    const n = hitsFor(tok).length;
    expect(n).toBeLessThanOrEqual(2);
    const rows = sql(`SELECT attempt FROM webhook_deliveries WHERE event_id='${ev.id}' ORDER BY attempt`).split("\n").filter(Boolean);
    expect(new Set(rows).size).toBe(rows.length); // no duplicated attempt number
    expect(Number(sql(`SELECT attempts FROM webhook_jobs WHERE event_id='${ev.id}'`))).toBeLessThanOrEqual(5);
    void tRestart;
  }, 120000);

  it("deleting the webhook drops pending deliveries (no further POSTs)", async () => {
    const o = await mkOrg(); const tok = rid();
    const h = await mkHook(o, `/500-${tok}`);
    seedEvent(o.org.id, h.id);
    expect(await until(() => hitsFor(tok).length >= 1, 8000)).toBe(true);
    expect((await api("DELETE", `/api/orgs/${o.org.id}/webhooks/${h.id}`, undefined, { token: o.token })).status).toBe(204);
    const n = hitsFor(tok).length;
    await sleep(BASE * 4 * 1000);
    expect(hitsFor(tok).length).toBe(n);
    expect(sql(`SELECT count(*) FROM webhook_jobs WHERE webhook_id='${h.id}'`)).toBe("0");
  }, 40000);

  it("registry still refuses a non-allow-listed loopback URL (400)", async () => {
    const o = await mkOrg();
    for (const u of ["http://127.0.0.1:9/x", "http://localhost/x", "http://169.254.169.254/latest", "http://[::1]/x"]) {
      const r = await api("POST", `/api/orgs/${o.org.id}/webhooks`, { url: u, events: ["event.cancelled"] }, { token: o.token });
      expect(r.status, u).toBe(400);
    }
  });
});
