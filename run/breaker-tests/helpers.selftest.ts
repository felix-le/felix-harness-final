// Proves the helpers work, against a tiny local server. Run: node helpers.selftest.ts
import { createServer } from "node:http";

const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/health") { res.end('{"status":"ok"}'); return; }
    if (req.url === "/echo") { res.end(JSON.stringify({ auth: req.headers.authorization ?? null, body })); return; }
    if (req.url === "/leak") { res.statusCode = 500; res.end('{"error":{"code":"internal","message":"SELECT * FROM users"}}'); return; }
    res.statusCode = 404; res.end('{"error":{"code":"not_found","message":"Not found"}}');
  });
});
await new Promise<void>((r) => server.listen(0, r));
const port = (server.address() as any).port;
process.env.API_URL = `http://localhost:${port}`;
const h = await import("./helpers.ts");

let failed = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "PASS" : "FAIL"} ${name}`); if (!cond) failed++; };
const throws = (fn: () => void) => { try { fn(); return false; } catch { return true; } };

await h.waitHealthy(5000); ok("waitHealthy", true);
const e = await h.api("POST", "/echo", { a: 1 }, { token: "t1" });
ok("api sends JSON and bearer token", e.body.auth === "Bearer t1" && e.body.body === '{"a":1}');
const raw = await h.api("POST", "/echo", undefined, { raw: "{broken" });
ok("api sends raw body", raw.body.body === "{broken");
const nf = await h.api("GET", "/nope");
ok("expectError passes on right status+code", !throws(() => h.expectError(nf, 404, "not_found")));
ok("expectError fails on wrong status", throws(() => h.expectError(nf, 400)));
ok("expectError fails on wrong code", throws(() => h.expectError(nf, 404, "conflict")));
const leak = await h.api("GET", "/leak");
ok("expectNoLeak fails on SQL in body", throws(() => h.expectNoLeak(leak)));
ok("expectNoLeak passes on clean body", !throws(() => h.expectNoLeak(nf)));
const p = await h.parallel(20, (i) => h.api("GET", "/health").then((r) => r.status + i * 0));
ok("parallel runs n calls", p.length === 20 && p.every((s) => s === 200));
const emails = new Set(Array.from({ length: 1000 }, () => h.uniqueEmail()));
ok("uniqueEmail unique over 1000", emails.size === 1000);

const t0 = Date.now();
const pr = await h.paced(100, 1, () => h.api("GET", "/health"));
const took = Date.now() - t0;
ok("paced sends rps x seconds at a steady rate", pr.length === 100 && took >= 900 && took < 2500 && pr.every((x) => x.status === 200 && x.ms >= 0));
const pe = await h.paced(10, 0.5, (i) => (i === 2 ? Promise.reject(new Error("boom")) : h.api("GET", "/health")));
ok("paced survives an error as status 0", pe.length === 5 && pe.filter((x) => x.status === 0).length === 1 && pe.filter((x) => x.status === 200).length === 4);
const st = h.latencyStats([{ ms: 10, status: 200 }, { ms: 20, status: 200 }, { ms: 1, status: 503 }, { ms: 40, status: 200 }, { ms: 5, status: 0 }]);
ok("latencyStats: p95 on 2xx only, errors counted apart", st.p50 === 20 && st.p95 === 40 && st.max === 40 && st.errors5xx === 1 && st.network === 1 && st.ok === 3 && st.count === 5);
server.close();
process.exit(failed ? 1 : 0);
