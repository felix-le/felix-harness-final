// Framework-layer breaker tests (VERIFY.md §5b). Ported from practice run-2
// (j1-scaffold, j1b-drain, j3-accounts S14/S14b/S15, token cases). Black box: API_URL only.
// Spec-dependent tests read the API profile in breaker-tests/routes.ts and FAIL loudly while it is unfilled.
// Nothing here is skipped. The DB-stop case lives in manual/db-stop.test.ts (opt-in, needs docker).
import { describe, it, expect, afterAll, beforeAll } from "vitest";
import net from "node:net";
import { createHmac } from "node:crypto";
import { API_URL, api, expectError, expectNoLeak, errorCode } from "./helpers.ts";
import { PROFILE, requireProfile, authOpts, withId, type ApiProfile } from "./routes.ts";

/** Body limit from docs/CAPACITY.md §3; fallback 10 KB. Set BODY_LIMIT if CAPACITY chose another value. */
const BODY_LIMIT = Number(process.env.BODY_LIMIT ?? 10240);
const UNKNOWN = "/__framework_probe_no_such_route__";

const u = new URL(API_URL);
/** Raw TCP request, so we control Content-Length, chunking and stalls. */
const raw = (head: string, body?: Buffer, opts: { wait?: number } = {}) =>
  new Promise<{ data: string; ms: number; closed: boolean }>((res) => {
    const t0 = Date.now();
    let data = "";
    let finished = false;
    const finish = (closed: boolean) => { if (!finished) { finished = true; res({ data, ms: Date.now() - t0, closed }); } };
    const s = net.connect(Number(u.port || 80), u.hostname, () => {
      s.write(head);
      if (body) s.write(body);
    });
    s.on("data", (d) => (data += d.toString()));
    s.on("error", () => {});
    s.on("close", () => finish(true));
    setTimeout(() => { s.destroy(); finish(false); }, opts.wait ?? 8000);
  });
/** Raw POST head. Sends the credential (bearer or custom header) when the API has auth, so body-limit probes test the body limit, not auth. */
type Auth = { token?: string; headers?: Record<string, string> };
const head = (path: string, extra: string, a: Auth = {}) =>
  `POST ${path} HTTP/1.1\r\nHost: ${u.host}\r\nContent-Type: application/json\r\n${a.token ? `Authorization: Bearer ${a.token}\r\n` : ""}${Object.entries(a.headers ?? {}).map(([k, v]) => `${k}: ${v}\r\n`).join("")}${extra}\r\n\r\n`;
const tokenOf = (P: ApiProfile): Promise<Auth> => authOpts(P);
const chunked = (total: number) => {
  const chunk = Buffer.alloc(65536, 65);
  const parts: Buffer[] = [];
  for (let sent = 0; sent < total; sent += chunk.length) parts.push(Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk, Buffer.from("\r\n"));
  parts.push(Buffer.from("0\r\n\r\n"));
  return Buffer.concat(parts);
};
const oversize = Math.max(BODY_LIMIT * 4, 3 * 1024 * 1024);

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const payload = () => ({ sub: "00000000-0000-4000-8000-000000000000", exp: Math.floor(Date.now() / 1000) + 3600 });
const signed = (secret: string) => {
  const h = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload())}`;
  return `${h}.${createHmac("sha256", secret).update(h).digest("base64url")}`;
};

afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

describe("framework: routing, ids and enumeration (every spec)", () => {
  it("unknown route without token → 404 in the CONTRACT error shape (no global auth)", async () => {
    const P = requireProfile();
    for (const path of [UNKNOWN, P.prefix + UNKNOWN]) {
      for (const m of ["GET", "POST", "DELETE"]) {
        const r = await api(m, path);
        expectError(r, 404);
        expectNoLeak(r);
      }
    }
  });

  for (const n of [3000, 9000, 15000]) {
    it(`id of ${n} chars: never 414 / framework body; auth → 401 without token, malformedIdStatus with; no auth → malformedIdStatus`, async () => {
      const P = requireProfile();
      const path = withId(P.idRoute, "a".repeat(n));
      // A long id is a wrong-format id: its status comes from CONTRACT (malformedIdStatus), never a hard-coded 404 (D-21).
      if (P.auth !== "none") {
        expectError(await api("GET", path), 401);
        expectError(await api("GET", path, undefined, await authOpts(P)), P.malformedIdStatus);
      } else {
        expectError(await api("GET", path), P.malformedIdStatus);
      }
    });
  }

  it("id above Node's header limit (~16 KB): 431 is information only; never 414 or 5xx", async () => {
    const P = requireProfile();
    const r = await api("GET", withId(P.idRoute, "a".repeat(20000)));
    if (r.status === 431) console.info("[info] id of 20000 chars → 431 from Node (above the header limit, not a failure)");
    // 431 is Node's header limit, not app behaviour — it stays in the accepted set untouched.
    // The other leg is a wrong-format id: its status comes from CONTRACT (malformedIdStatus).
    expect(P.auth !== "none" ? [401, P.malformedIdStatus, 431] : [P.malformedIdStatus, 431]).toContain(r.status);
  });

  it("enumeration: missing id → missingIdStatus, wrong-format id → malformedIdStatus (two separate CONTRACT values)", async () => {
    const P = requireProfile();
    const o = await authOpts(P);
    const a = await api("GET", withId(P.idRoute, P.missingId), undefined, o);
    const b = await api("GET", withId(P.idRoute, P.badId), undefined, o);
    // The two cases are NOT asserted equal: a missing id and a wrong-format id are
    // different CONTRACT statuses (missingIdStatus, default 404; malformedIdStatus).
    expectError(a, P.missingIdStatus ?? 404);
    expectError(b, P.malformedIdStatus);
  });

  it("id route, other CONTRACT methods (idRouteMethods): missing and wrong-format id → CONTRACT statuses, never 5xx", async () => {
    const P = requireProfile();
    const o = await authOpts(P);
    for (const m of P.idRouteMethods ?? []) {
      for (const id of [P.missingId, P.badId]) {
        const r = await api(m, withId(P.idRoute, id), m === "DELETE" ? undefined : {}, o);
        expect(r.status, `${m} ${id}`).toBeLessThan(500);
        // Accepted set comes from CONTRACT: wrong-format id → malformedIdStatus,
        // missing id → missingIdStatus (default 404); 422 covers validation variants.
        expect([P.malformedIdStatus, P.missingIdStatus ?? 404, 422]).toContain(r.status);
      }
    }
  });
});

describe("framework: input", () => {
  // D-26: explicit 30 s timeout — the NUL test timed out at 10,006 / 10,081 ms under
  // the root config's 10 s timeout after the parallel-writes burst saturated the CPU.
  // It runs BEFORE the parallel-writes test below, so its token setup never runs on a
  // just-saturated CPU. Note: after B7 the NUL test still mints its own token via
  // authOpts(P) → getToken() (≈ 400 ms, two argon2 hashes) — fine in isolation,
  // and the reorder + 30 s timeout cover it.
  it("NUL byte (\\u0000) in a string field → 400, never 500", { timeout: 30000 }, async () => {
    const P = requireProfile();
    const p = P.nulProbe;
    const r = await api(p.method, p.path, p.body, p.auth ? await authOpts(P) : {});
    expectError(r, 400);
    expectNoLeak(r);
  });
});

describe("framework: contention (cards C2 / C3)", () => {
  // D-25: tokens are created ONCE here, in small batches (5 concurrent), never
  // inside the probe. 50 parallel argon2 registers (~200 ms each on a small
  // machine) exceed the pool-wait budget and 503 during setup; sequential
  // creation of 50 tokens at ~400 ms each is ≈ 20 s against hookTimeout 30 s —
  // neither fully parallel nor sequential is acceptable. If token creation
  // itself 503s here, the test fails with "setup could not mint tokens" — a
  // setup failure, never reported as a contention failure.
  let tokens: string[] = [];
  beforeAll(async () => {
    const P = requireProfile();
    const c = P.contended;
    if (c === undefined || "none" in c) return;
    const n = c.n ?? 50;
    const BATCH = 5;
    try {
      for (let s = 0; s < n; s += BATCH) {
        const m = Math.min(BATCH, n - s);
        const batch = await Promise.all(
          Array.from({ length: m }, () => (P.auth === "none" ? Promise.resolve("") : P.getToken!())),
        );
        tokens.push(...batch);
      }
    } catch (e) {
      throw new Error(`setup could not mint tokens: ${(e as Error).message}`);
    }
  }, 60_000);
  it("n parallel writes on one contended resource → 0 × 5xx (conflicts are 409 or retried, never 500/503)", async () => {
    const P = requireProfile();
    const c = P.contended;
    if (c === undefined) throw new Error('routes.ts: set PROFILE.contended (a run(i, token) probe), or { none: "<reason>" } if the CONTRACT has no contended write');
    if ("none" in c) { console.info(`[NOT RUN] contention probe: ${c.none}`); return; }
    const n = c.n ?? 50;
    const rs = await Promise.all(Array.from({ length: n }, (_, i) => c.run(i, tokens[i])));
    const bad = rs.filter((r) => r.status >= 500).map((r) => r.status);
    expect(bad, `5xx answers: ${bad.join(",")}`).toEqual([]);
  }, 60_000);
});

// JWT token cases exist only for bearer auth (card C1 token / roles) AND only when an
// auth-required id route exists. PROFILE is a static import, so this is decided at
// collect time from constants (not a beforeAll value). While PROFILE is null the block
// is still registered and FAILS (requireProfile throws). When PROFILE is filled but no
// id route requires auth, the cases are NOT RUN at collect time — no describe block is
// registered — with the reason below, never FAIL. Never fall back to P.idRoute: it may
// be public, and the token cases must not run against a public route (D-21).
// Header mode (API key): no JWT cases; missing credential → 401 is covered by the long-id cases above.
const AUTH_MODE = (PROFILE as ApiProfile | null)?.auth;
const AUTH_ID_ROUTE = (PROFILE as ApiProfile | null)?.authIdRoute;
const TOKEN_CASES = PROFILE === null || (AUTH_MODE !== "none" && AUTH_MODE !== "header" && AUTH_ID_ROUTE !== undefined);
if (TOKEN_CASES) {
  describe("framework: tokens (C1 token / roles)", () => {
    it("token signed with a wrong secret → 401", async () => {
      const P = requireProfile();
      for (const s of ["wrong-secret", "dev-only-change-in-production", "secret"]) {
        expectError(await api("GET", withId(P.authIdRoute!, P.missingId), undefined, { token: signed(s) }), 401);
      }
    });
    it("alg:none token → 401", async () => {
      const P = requireProfile();
      for (const alg of ["none", "NONE"]) {
        const t = `${b64({ alg, typ: "JWT" })}.${b64(payload())}.`;
        expectError(await api("GET", withId(P.authIdRoute!, P.missingId), undefined, { token: t }), 401);
      }
    });
  });
} else if (AUTH_MODE !== "none" && AUTH_MODE !== "header") {
  console.info("[NOT RUN] no auth-required id route in CONTRACT");
} else {
  console.info(`[info] PROFILE.auth = ${AUTH_MODE}: JWT token cases are not part of this API (card C1)`);
}

describe("framework: non-JSON success routes", () => {
  it("each nonJson route: right status, header present, body is not the JSON error shape", async () => {
    const P = requireProfile();
    for (const n of P.nonJson ?? []) {
      const r = await n.run();
      expect(r.status, n.name).toBe(n.status);
      if (n.header) expect(r.headers.get(n.header), `${n.name}: header ${n.header}`).toBeTruthy();
      expect(errorCode(r), `${n.name}: body must not be an error`).toBeUndefined();
    }
  });
});

describe("framework: body limit and stalled bodies", () => {
  it(`oversize body with Content-Length (> ${BODY_LIMIT} B) → 413, readable`, async () => {
    const R = requireProfile();
    const body = Buffer.alloc(BODY_LIMIT * 4, 65);
    const r = await raw(head(R.postRoute, `Content-Length: ${body.length}`, await tokenOf(R)), body, { wait: 8000 });
    expect(r.data).toMatch(/^HTTP\/1\.1 413/);
    expect(r.data.length).toBeGreaterThan(0); // readable response (error shape is checked by expectError elsewhere)
  });

  it("oversize chunked body → 413, readable in ≥ 90% of 20 tries (never 2xx/5xx)", async () => {
    const R = requireProfile();
    let hit = 0;
    const N = 20;
    const tok = await tokenOf(R);
    for (let i = 0; i < N; i++) {
      const r = await raw(head(R.postRoute, "Transfer-Encoding: chunked", tok), chunked(oversize), { wait: 5000 });
      expect(r.data).not.toMatch(/HTTP\/1\.1 (2|5)\d\d/);
      if (r.data.includes(" 413 ")) hit++;
    }
    expect(hit).toBeGreaterThanOrEqual(N * 0.9);
  }, 90_000);

  it("stalled body (declares 50 MB, sends nothing): socket closes, /health stays responsive", async () => {
    const R = requireProfile();
    const p = raw(head(R.postRoute, "Content-Length: 52428800", await tokenOf(R)), undefined, { wait: 12_000 });
    await new Promise((r) => setTimeout(r, 500));
    const t = Date.now();
    expect((await api("GET", "/health")).status).toBe(200);
    expect(Date.now() - t).toBeLessThan(1500);
    const r = await p;
    expect(r.closed || r.data.includes(" 413 ")).toBe(true);
  }, 20_000);

  it("stalled body under the limit (declares 20 KB, sends 100 B): closed within requestTimeout", async () => {
    const R = requireProfile();
    const r = await raw(head(R.postRoute, "Content-Length: 20000", await tokenOf(R)), Buffer.alloc(100, 65), { wait: 40_000 });
    expect(r.closed || r.data.includes(" 413 ")).toBe(true);
    expect(r.ms).toBeLessThan(35_000);
  }, 50_000);

  it("/health is 200 after the bad requests above", async () => {
    expect((await api("GET", "/health")).status).toBe(200);
  });
});
