// J12 delivery-time SSRF / signature attacks (X47-X55). Needs the delivery stack:
//   API_URL=http://localhost:8083 (WEBHOOK_ALLOWED_HOSTS=receiver, WEBHOOK_RETRY_BASE_SECONDS=1), compose project j12sec,
//   a receiver container (alias "receiver", host port 9100 -> 9000; :9001 is the "followed" sink) and `docker exec` access.
// Events are injected by SQL because no route emits yet; that is the same row shape insertEvent writes.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { api, uniqueEmail } from "../helpers.ts";

const DB = process.env.SEC_DB_CONTAINER ?? `${process.env.DC_PROJECT ?? "s7b"}-db-1`;
const RECV = process.env.SEC_RECEIVER_ADMIN ?? "http://localhost:9100";
const RECV_NAME = process.env.SEC_RECEIVER_CONTAINER ?? "j12recv";
const NET = process.env.SEC_NETWORK ?? "j12sec_default";
const sql = (q: string) => execFileSync("docker", ["exec", DB, "psql", "-U", "postgres", "app", "-At", "-c", q], { encoding: "utf8" }).trim();
const rid = () => Math.random().toString(36).slice(2, 12).padEnd(22, "A").slice(0, 22);
const recvLog = async (): Promise<any[]> => (await (await fetch(RECV + "/_log")).json()) as any[];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let tok: string, org: any;
const mkWebhook = async (url: string) => {
  const r = await api("POST", `/api/orgs/${org.id}/webhooks`, { url, events: ["order.paid"] }, { token: tok });
  expect(r.status, r.text).toBe(201);
  return { id: r.body.webhook.id as string, secret: r.body.secret as string };
};
const rawWebhook = (url: string) => { const id = "whk_" + rid(); sql(`INSERT INTO webhooks (id, org_id, url, events, secret) VALUES ('${id}','${org.id}','${url}','{order.paid}','whsec_raw')`); return id; };
const inject = (whId: string, payload: any = { data: { ticket: { id: "t1" } } }) => {
  const e = "whe_" + rid(); const p = JSON.stringify({ id: e, type: "order.paid", created_at: new Date().toISOString(), ...payload }).replace(/'/g, "''");
  sql(`INSERT INTO webhook_events (id, org_id, type, payload) VALUES ('${e}','${org.id}','order.paid','${p}'); INSERT INTO webhook_jobs (event_id, webhook_id) VALUES ('${e}','${whId}')`);
  return e;
};
const deliveries = async (whId: string) => (await api("GET", `/api/orgs/${org.id}/webhooks/${whId}/deliveries`, undefined, { token: tok })).body.items ?? (await api("GET", `/api/orgs/${org.id}/webhooks/${whId}/deliveries`, undefined, { token: tok })).body;
const waitDeliv = async (whId: string, n = 1, ms = 15000) => { const end = Date.now() + ms; let d: any[] = []; while (Date.now() < end) { d = await deliveries(whId); if (Array.isArray(d) && d.length >= n) return d; await sleep(300); } return Array.isArray(d) ? d : []; };

beforeAll(async () => {
  const r = await api("POST", "/api/auth/register", { email: uniqueEmail("d"), password: "secret12345", name: "n" });
  tok = r.body.token;
  org = (await api("POST", "/api/orgs", { name: "D", slug: "d" + Math.random().toString(36).slice(2, 12) }, { token: tok })).body.org;
  await fetch(RECV + "/_reset");
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("X51 signature and secret handling", () => {
  it("signature = HMAC(secret, ts.raw_body); secret never on the wire; wrong secret / tamper fail", async () => {
    const w = await mkWebhook("http://RECEIVER:9000/ok");
    inject(w.id);
    const d = await waitDeliv(w.id);
    expect(d.length).toBe(1); expect(d[0].status_code).toBe(200);
    const hit = (await recvLog()).find((h) => h.url === "/ok" && h.port === 9000)!;
    expect(hit).toBeTruthy();
    const ts = hit.headers["x-gatehouse-timestamp"], sig = hit.headers["x-gatehouse-signature"];
    expect(ts).toMatch(/^\d{10}$/); expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    const mac = (s: string, t: string, b: string) => "sha256=" + createHmac("sha256", s).update(`${t}.${b}`).digest("hex");
    expect(mac(w.secret, ts, hit.body)).toBe(sig);
    expect(mac(w.secret, ts, hit.body + " ")).not.toBe(sig);
    expect(mac(w.secret, String(Number(ts) + 1), hit.body)).not.toBe(sig);
    expect(mac("whsec_other", ts, hit.body)).not.toBe(sig);
    const wire = JSON.stringify(hit.headers) + hit.body;
    expect(wire).not.toContain(w.secret); expect(wire).not.toContain(w.secret.replace("whsec_", ""));
    expect(Math.abs(Date.now() / 1000 - Number(ts))).toBeLessThan(30);
    expect(Object.keys(hit.headers).filter((h) => /auth|cookie|token/i.test(h))).toEqual([]);
  });
});

describe("X50 redirects are not followed", () => {
  it("302 to another allow-listed port and 307 to metadata: recorded as failure, Location never requested", async () => {
    await fetch(RECV + "/_reset");
    for (const [path, code] of [["/redir", 302], ["/redir-meta", 307]] as const) {
      const w = await mkWebhook(`http://receiver:9000${path}`);
      inject(w.id);
      const d = await waitDeliv(w.id);
      expect(d[0].status_code, path).toBe(code);
    }
    await sleep(1500);
    expect((await recvLog()).filter((h) => h.port === 9001 || h.url === "/followed")).toEqual([]);
  });
});

describe("X53 deadline and body handling", () => {
  it("receiver that never answers: attempt ends ~5 s with null status; API stays responsive", async () => {
    const w = await mkWebhook("http://receiver:9000/hang");
    const t0 = Date.now(); inject(w.id);
    const probes: number[] = [];
    for (let i = 0; i < 5; i++) { const t = Date.now(); expect((await api("GET", "/health")).status).toBe(200); probes.push(Date.now() - t); await sleep(500); }
    expect(Math.max(...probes)).toBeLessThan(500);
    const d = await waitDeliv(w.id, 1, 12000);
    const took = Date.now() - t0;
    expect(d.length).toBeGreaterThanOrEqual(1); expect(d[0].status_code).toBeNull();
    expect(took).toBeGreaterThan(4000); expect(took).toBeLessThan(9000);
  }, 30000);
  it("endless slow-drip body and 2 GB streaming body: attempt closes, no memory blowup, API alive", async () => {
    const mem = () => execFileSync("docker", ["stats", "--no-stream", "--format", "{{.MemUsage}}", process.env.SEC_API_CONTAINER ?? "j12sec-api-1"], { encoding: "utf8" }).trim();
    const before = mem();
    for (const p of ["/drip", "/huge"]) {
      const w = await mkWebhook(`http://receiver:9000${p}`); inject(w.id);
      const d = await waitDeliv(w.id, 1, 12000);
      expect(d.length, p).toBeGreaterThanOrEqual(1); expect(d[0].status_code, p).toBe(200);
    }
    await sleep(1000);
    expect((await api("GET", "/health")).status).toBe(200);
    const m = /([\d.]+)(MiB|GiB)/.exec(mem())!; const mb = m[2] === "GiB" ? +m[1] * 1024 : +m[1];
    expect(mb, `before=${before}`).toBeLessThan(400);
  }, 40000);
});

describe("X49 IP literals bypassing the allow-list (rows inserted by SQL)", () => {
  it("private/loopback/metadata/encoded/mapped literals and userinfo: no TCP connect, status_code null", async () => {
    const ip = execFileSync("docker", ["inspect", RECV_NAME, "--format", `{{(index .NetworkSettings.Networks "${NET}").IPAddress}}`], { encoding: "utf8" }).trim();
    expect(ip).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    await fetch(RECV + "/_reset");
    const urls = [`http://${ip}:9000/ok`, `http://[::ffff:${ip}]:9000/ok`, `http://receiver@${ip}:9000/ok`, `http://receiver:x@receiver:9000/ok`, "http://127.0.0.1:9000/ok", "http://[::1]:9000/ok",
      "http://169.254.169.254/latest", "http://2130706433:9000/ok", "http://0x7f.1:9000/ok", "http://localhost:9000/ok", "http://receiver.localhost:9000/ok", "http://receiver.evil.com:9000/ok", "ftp://receiver/x", "file:///etc/passwd"];
    const ids = urls.map((u) => ({ u, id: rawWebhook(u) }));
    ids.forEach((x) => inject(x.id));
    for (const x of ids) { const d = await waitDeliv(x.id, 1, 15000); expect(d.length, x.u).toBeGreaterThanOrEqual(1); expect(d[0].status_code, x.u).toBeNull(); }
    expect((await recvLog()).filter((h) => h.url.startsWith("/ok"))).toEqual([]);
  }, 60000);
});

describe("X47/X48 DNS rebinding at delivery time", () => {
  it("name that did not resolve at registration later resolves to a private IP: blocked, no request", async () => {
    const host = `rebind${Math.random().toString(36).slice(2, 8)}.example.test`;
    const w = await mkWebhook(`http://${host}:9000/ok`); // unresolvable at registration (accepted, D37)
    await fetch(RECV + "/_reset");
    execFileSync("docker", ["network", "disconnect", NET, RECV_NAME]);
    execFileSync("docker", ["network", "connect", "--alias", "receiver", "--alias", host, NET, RECV_NAME]);
    try {
      inject(w.id);
      const d = await waitDeliv(w.id, 1, 15000);
      expect(d.length).toBeGreaterThanOrEqual(1); expect(d[0].status_code).toBeNull();
      expect((await recvLog()).filter((h) => h.url === "/ok")).toEqual([]);
    } finally { /* alias on an already-connected container cannot be removed alone; the stack is torn down after the run */ }
  }, 30000);
});
