# generated-code.md — every non-md harness file

Each section = one file: the heading is its path, the fenced block is its full content. `harness-files/generate.py` writes each block to that path unchanged. BUILD-HARNESS §4 deltas are already folded in.

## `.claude/hooks/compact-handoff.py`

```
#!/usr/bin/env python3
"""SessionStart hook (matcher "compact"): after an automatic compaction, print the
5-line handoff from work/STATUS.md and the last log line, so the orchestrator resumes
from disk instead of trusting the summary (SKILL.md §3c).

Stdout of a SessionStart hook is added to the context. Never fails the session:
any error prints a short note and exits 0. Reads no secrets.
"""
import os
import sys
from pathlib import Path


def field(status: str, name: str) -> str:
    for line in status.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 2 and cells[0] == name:
            return cells[1]
    return "?"


def main() -> int:
    root = Path(os.environ.get("CLAUDE_PROJECT_DIR", "."))
    status_p = root / "work" / "STATUS.md"
    if not status_p.exists():
        print("[compact-handoff] no work/STATUS.md yet: nothing to resume.")
        return 0
    s = status_p.read_text(encoding="utf-8", errors="replace")
    last_log = ""
    log_files = sorted((root / "work" / "logs").glob("*_s*.md")) if (root / "work" / "logs").exists() else []
    if log_files:
        lines = [l for l in log_files[-1].read_text(encoding="utf-8", errors="replace").splitlines() if l.strip()]
        last_log = lines[-1] if lines else ""
    print("CONTEXT WAS COMPACTED. Resume from disk, not from the summary (SKILL.md §3c):")
    print(f"1. Where we are: step {field(s, 'Step')} · job {field(s, 'Job')} · branch {field(s, 'Branch')}")
    print(f"2. Last gate: {field(s, 'Gate')} · last green commit {field(s, 'Last green commit')} (check with git log)")
    print(f"3. Next fixed time: {field(s, 'Next fixed time')} · timebox {field(s, 'Timebox')}")
    print(f"4. Waiting on: {field(s, 'Open escalations')}")
    print(f"5. Last log line: {last_log or '?'}")
    print("If a job was running: re-issue its job file path and continue from STATUS and git log.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # never block the session
        print(f"[compact-handoff] could not read STATUS ({type(e).__name__}); read work/STATUS.md and git log yourself.")
        sys.exit(0)
```

## `.claude/hooks/guard-breaker-tests.py`

```
"""PreToolUse hook (Write|Edit|MultiEdit).

Rule 1: nobody may write `.claude/settings.json` or anything under `.claude/hooks/`
        (any writer, main session or subagent). `deny Write(...)` has no effect,
        so this hook is the only machine guard for Write.
Rule 2: only breaker agents may write files under breaker-tests/.

Claude Code passes `agent_type` in the hook input when a subagent calls the tool.
The main session has no `agent_type`. MultiEdit input has `tool_input.file_path`
like Edit. Exit code 2 blocks the tool call.
Known limit: this guards Write, Edit and MultiEdit only. A Bash redirect can still write there.
"""
import json
import sys

BREAKERS = {"test-breaker", "security-breaker"}

data = json.load(sys.stdin)
path = data.get("tool_input", {}).get("file_path", "") or ""
writer = data.get("agent_type") or "main"

norm = path.replace("\\", "/")
if (
    norm.endswith("/.claude/settings.json")
    or norm == ".claude/settings.json"
    or "/.claude/hooks/" in norm
    or norm.startswith(".claude/hooks/")
):
    print(
        f"BLOCKED: .claude/settings.json and .claude/hooks/ are locked for every writer (writer: {writer}). "
        "The human edits them in another terminal, then /resume-flow.",
        file=sys.stderr,
    )
    sys.exit(2)
if ("/breaker-tests/" in norm or norm.startswith("breaker-tests/")) and writer not in BREAKERS:
    print(
        f"BLOCKED: only breaker agents may write breaker-tests/ (writer: {writer})",
        file=sys.stderr,
    )
    sys.exit(2)
sys.exit(0)
```

## `.claude/hooks/selftest.sh`

```
#!/usr/bin/env bash
# Prove the guard fires (breaker-tests/ and the locked .claude/settings.json, .claude/hooks/). Unit level: feeds fake hook inputs, no Claude call.
# Usage: bash .claude/hooks/selftest.sh   (exit 0 = all cases as expected)
set -u
HOOK="$(dirname "$0")/guard-breaker-tests.py"
fail=0
check() { # name, json, expected_exit
  printf '%s' "$2" | python3 "$HOOK" >/dev/null 2>&1; got=$?
  if [ "$got" = "$3" ]; then echo "PASS $1 (exit $got)"; else echo "FAIL $1 (exit $got, want $3)"; fail=1; fi
}
check "main writes breaker-tests"          '{"tool_input":{"file_path":"/r/breaker-tests/a.test.ts"}}' 2
check "main writes relative breaker-tests" '{"tool_input":{"file_path":"breaker-tests/a.test.ts"}}' 2
check "maker writes breaker-tests"         '{"agent_type":"maker","tool_input":{"file_path":"/r/breaker-tests/a.test.ts"}}' 2
check "test-breaker writes breaker-tests"  '{"agent_type":"test-breaker","tool_input":{"file_path":"/r/breaker-tests/a.test.ts"}}' 0
check "security-breaker writes"            '{"agent_type":"security-breaker","tool_input":{"file_path":"/r/breaker-tests/s.test.ts"}}' 0
check "main writes api/"                   '{"tool_input":{"file_path":"/r/api/src/app.ts"}}' 0
check "test-breaker writes api/ (allowed by hook; agent rules forbid)" '{"agent_type":"test-breaker","tool_input":{"file_path":"/r/api/src/app.ts"}}' 0
check "main MultiEdit api/x (still allowed)" '{"tool_name":"MultiEdit","tool_input":{"file_path":"/r/api/x.ts"}}' 0
check "main writes .claude/settings.json"   '{"tool_input":{"file_path":"/r/.claude/settings.json"}}' 2
check "test-breaker writes .claude/hooks/"  '{"agent_type":"test-breaker","tool_input":{"file_path":"/r/.claude/hooks/x.py"}}' 2
check "maker writes .claude/settings.json"  '{"agent_type":"maker","tool_input":{"file_path":"/r/.claude/settings.json"}}' 2
exit $fail
```

## `.claude/settings.json`

```
{
  "permissions": {
    "allow": [
      "Bash(docker:*)",
      "Bash(docker compose:*)",
      "Bash(npm:*)",
      "Bash(npx:*)",
      "Bash(node:*)",
      "Bash(git:*)",
      "Bash(gh repo view:*)",
      "Bash(curl:*)",
      "Bash(date:*)",
      "Bash(TZ=America/Toronto date:*)",
      "Bash(cp:*)",
      "Bash(rm -r:*)",
      "Bash(bash .claude/hooks/selftest.sh)",
      "Bash(python3 .claude/hooks/:*)",
      "Bash(python3 tools/usage-report.py:*)",
      "Bash(python3 tools/export-chat-logs.py:*)",
      "Bash(python3 tools/check-layout.py:*)",
      "Bash(python3 tools/make-beginning.py:*)",
      "Bash(python3 tools/make-ending.py:*)",
      "Bash(gh auth status:*)",
      "Bash(gh auth switch:*)",
      "Bash(gh api user:*)",
      "Bash(test:*)",
      "Bash(python3 --version)",
      "Bash(mkdir:*)",
      "Bash(git worktree add:*)",
      "Bash(git worktree remove:*)",
      "Bash(docker compose -p proof:*)",
      "Bash(bash tools/muse-review.sh:*)",
      "Bash(bash tools/gemini-review.sh:*)",
      "Bash(python3 tools/make-harness-page.py:*)",
      "Bash(git push -u origin job/:*)",
      "Bash(git -C:*)"
    ],
    "deny": [
      "Read(**/.env)",
      "Read(**/.env.*)",
      "Read(**/*.pem)",
      "Read(**/*.key)",
      "Read(~/.ssh/**)",
      "Read(~/.config/gh/**)",
      "Bash(git push --force:*)",
      "Bash(git push -f:*)",
      "Bash(rm -rf:*)",
      "Bash(gh repo delete:*)",
      "Edit(.claude/settings.json)",
      "Edit(.claude/hooks/**)"
    ]
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit",
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-breaker-tests.py\""
          }
        ]
      }
    ],
    "SessionStart": [
      {
        "matcher": "compact",
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"$CLAUDE_PROJECT_DIR/.claude/hooks/compact-handoff.py\""
          }
        ]
      }
    ]
  }
}
```

## `.dockerignore`

```
.env
node_modules
.git
work/logs
chat-logs
```

## `.env.example`

```
# Copy this file to .env by hand on event day and fill the values. Never commit .env.
# Used only when the organizers allow third-party AI (organizer gate D1); otherwise Opus reviews alone.
MUSE_AI_API=
GEMINI_AI_API=
```

## `.gitignore`

```
node_modules
.env
dist
.claude/settings.local.json
run*/
brain/
.claude/worktrees/
*.key
```

## `breaker-tests/framework.test.ts`

```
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
```

## `breaker-tests/helpers.selftest.ts`

```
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
```

## `breaker-tests/helpers.ts`

```
// Shared black-box helpers for breaker tests. No dependency on app code.
// Target: API_URL (default http://localhost:8080). Node 22+ (global fetch).

export const API_URL = (process.env.API_URL ?? "http://localhost:8080").replace(/\/$/, "");

export type Res = { status: number; body: any; text: string; headers: Headers; ms: number };

type Opts = { token?: string; headers?: Record<string, string>; raw?: string; contentType?: string; timeoutMs?: number; redirect?: "follow" | "manual" };

/** One HTTP call. `body` is sent as JSON unless `opts.raw` is given (for broken JSON / wrong types). */
export async function api(method: string, path: string, body?: unknown, opts: Opts = {}): Promise<Res> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token !== undefined) headers["authorization"] = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.raw !== undefined) payload = opts.raw;
  else if (body !== undefined) payload = JSON.stringify(body);
  if (payload !== undefined) headers["content-type"] = opts.contentType ?? "application/json";
  const t0 = performance.now();
  // Redirects are NOT followed by default: a 302 is a result to check (non-JSON routes), not something to hide.
  const r = await fetch(API_URL + path, { method, headers, body: payload, redirect: opts.redirect ?? "manual", signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000) });
  const text = await r.text();
  let parsed: any = undefined;
  try { parsed = text ? JSON.parse(text) : undefined; } catch { parsed = undefined; }
  return { status: r.status, body: parsed, text, headers: r.headers, ms: performance.now() - t0 };
}

/** A unique short name per call (usernames, aliases), safe for parallel tests. */
export function uniqueName(prefix = "u"): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** A unique email per call, safe for parallel tests. */
export function uniqueEmail(prefix = "u"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}@example.test`;
}

/** Run fn(i) n times at once and return all results in order. */
export async function parallel<T>(n: number, fn: (i: number) => Promise<T>): Promise<T[]> {
  return Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
}

/** How to read the error code from an error body. Default accepts the two common shapes:
 *  { error: { code, message } } → code, and { error: "message" } → the message.
 *  The API profile in routes.ts may replace it (setErrorShape) when the day's CONTRACT uses another shape. */
let errorCodeOf: (body: any) => string | undefined = (b) => {
  const e = b?.error;
  if (typeof e === "string") return e;
  if (e && typeof e.code === "string") return e.code;
  return undefined;
};
export function setErrorShape(fn: (body: any) => string | undefined): void { errorCodeOf = fn; }

/** Assert a status code and the day's error shape (and the code, when given). */
export function expectError(res: Res, status: number, code?: string): void {
  if (res.status !== status) {
    throw new Error(`expected status ${status}, got ${res.status}: ${res.text.slice(0, 300)}`);
  }
  const c = errorCodeOf(res.body);
  if (c === undefined) {
    throw new Error(`expected the CONTRACT error shape, got: ${res.text.slice(0, 300)}`);
  }
  if (code !== undefined && c !== code) {
    throw new Error(`expected error code "${code}", got "${c}"`);
  }
}

/** The error code of a response, or undefined when the body is not the error shape. */
export function errorCode(res: Res): string | undefined {
  return errorCodeOf(res.body);
}

/** Assert a body never leaks internals (SQL, driver names, stack traces). */
export function expectNoLeak(res: Res): void {
  const bad = [/\bSELECT\b/i, /\bINSERT\b/i, /\bpg\b/, /postgres/i, /\bat .+\.(js|ts):\d+/, /stack/i];
  for (const re of bad) if (re.test(res.text)) throw new Error(`response leaks internals (${re}): ${res.text.slice(0, 300)}`);
}

/** Wait until GET /health returns 200, or throw after timeoutMs. */
export async function waitHealthy(timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if ((await api("GET", "/health")).status === 200) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`app not healthy at ${API_URL}/health after ${timeoutMs} ms`);
}

export type Timed = { status: number; ms: number; sendLagMs: number; error?: string; res?: Res };

/**
 * Open-model load (like k6 constant-arrival-rate): request i is due at start + i/rps.
 * Latency is measured from the DUE time, not from when the client got round to sending,
 * so client-side lag cannot hide slowness (no coordinated omission). sendLagMs reports that lag.
 * A network error or client timeout never aborts the run: it becomes { status: 0, error }.
 */
export async function paced(rps: number, seconds: number, fn: (i: number) => Promise<Res>): Promise<Timed[]> {
  const total = Math.round(rps * seconds);
  const gap = 1000 / rps;
  const start = performance.now();
  const runs: Promise<Timed>[] = [];
  for (let i = 0; i < total; i++) {
    const due = start + i * gap;
    const wait = due - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const sentAt = performance.now();
    const from = Math.min(due, sentAt); // timers can fire a hair early
    const sendLagMs = Math.max(0, sentAt - due);
    runs.push(
      fn(i).then(
        (res) => ({ status: res.status, ms: performance.now() - from, sendLagMs, res }),
        (e) => ({ status: 0, ms: performance.now() - from, sendLagMs, error: String(e?.cause?.code ?? e?.name ?? e) }),
      ),
    );
  }
  return Promise.all(runs);
}

/**
 * Latency percentiles over SUCCESSFUL (2xx) responses only, so fast 503s cannot pull p95 down.
 * Call it once per route (do not mix login with reads). Nearest-rank percentile.
 */
export function latencyStats(results: { status: number; ms: number }[]): {
  count: number; ok: number; p50: number; p95: number; max: number; errors4xx: number; errors5xx: number; network: number;
} {
  const ms = results.filter((r) => r.status >= 200 && r.status < 300).map((r) => r.ms).sort((a, b) => a - b);
  const at = (q: number) => (ms.length ? ms[Math.min(ms.length - 1, Math.ceil(q * ms.length) - 1)] : 0);
  return {
    count: results.length, ok: ms.length, p50: at(0.5), p95: at(0.95), max: ms[ms.length - 1] ?? 0,
    errors4xx: results.filter((r) => r.status >= 400 && r.status < 500).length,
    errors5xx: results.filter((r) => r.status >= 500).length,
    network: results.filter((r) => r.status === 0).length,
  };
}
```

## `breaker-tests/manual/db-stop.test.ts`

```
// MANUAL / OPT-IN (VERIFY.md §5b): stops the DB container, so it is excluded from
// `npm test` and runs only via `npm run test:dbstop`. Needs docker compose access to the stack
// under test: set COMPOSE_PROJECT to that stack's project name (e.g. g3clean) and API_URL to its port.
// Record it in checks.md as its own row; if it was not run, it is NOT RUN, not pass.
import { describe, it, expect, afterAll } from "vitest";
import { execSync } from "node:child_process";
import { api, expectError, waitHealthy } from "../helpers.ts";
import { requireProfile, authOpts, withId } from "../routes.ts";

const compose = `docker compose ${process.env.COMPOSE_PROJECT ? "-p " + process.env.COMPOSE_PROJECT : ""}`;

afterAll(async () => {
  execSync(`${compose} start db`, { stdio: "inherit" });
  await waitHealthy(60_000);
}, 90_000);

describe("framework: DB stopped (manual)", () => {
  it("DB down → 503 service_unavailable (never 500, no hang); recovers when DB is back", async () => {
    const P = requireProfile();
    const o = await authOpts(P);
    const path = withId(P.idRoute, P.missingId);
    expectError(await api("GET", path, undefined, o), 404);

    execSync(`${compose} stop db`, { stdio: "inherit" });
    const r = await api("GET", path, undefined, { ...o, timeoutMs: 15_000 });
    expectError(r, 503);
    // /health may be liveness-only (200) or check the DB (503); either is fine, but never a 5xx other than 503 or a hang.
    expect([200, 503]).toContain((await api("GET", "/health", undefined, { timeoutMs: 15_000 })).status);

    execSync(`${compose} start db`, { stdio: "inherit" });
    await waitHealthy(60_000);
    expectError(await api("GET", path, undefined, o), 404);
  }, 120_000);
});
```

## `breaker-tests/package-lock.json`

```
{
  "name": "breaker-tests",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "breaker-tests",
      "devDependencies": {
        "vitest": "^3.2.0"
      }
    },
    "node_modules/@esbuild/aix-ppc64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/aix-ppc64/-/aix-ppc64-0.28.2.tgz",
      "integrity": "sha512-XExcO+dvLKvVtNTibSTBej1NCAbaGhWn9Ww1ZPx80qsahhPFe/8jgWP0IchNe0F3HwkU7n8ejhH8bjonqht8mQ==",
      "cpu": [
        "ppc64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "aix"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/android-arm": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/android-arm/-/android-arm-0.28.2.tgz",
      "integrity": "sha512-kXXoiPVVGQcnIYGOeaovwOURpniDBpSq4A03qkQ+BMQqtGG6HYap3xne9C1O1yo4TR3qxlCX5IqqmX6fFo2Lqg==",
      "cpu": [
        "arm"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "android"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/android-arm64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/android-arm64/-/android-arm64-0.28.2.tgz",
      "integrity": "sha512-5YfKeeI8qWfBZIX+u2xZC3Zlb3Os/gLS2sbEKM+I4ZOcsWmHS2WLysCcQZDAFRslDUU5Oiq44gf6PYN1vGwG5A==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "android"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/android-x64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/android-x64/-/android-x64-0.28.2.tgz",
      "integrity": "sha512-O387ite7SzUyCcy3JQX4P4bLtEA7bLLkx+esve5JHnyYfNTxcVpXZo9jhdB0lTKN44gztELTdU7nS8Nr16Fs1Q==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "android"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/darwin-arm64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/darwin-arm64/-/darwin-arm64-0.28.2.tgz",
      "integrity": "sha512-n4KqkOQrraxHJcgjM1RvwbigfQKIKJVpM7xp+KsxiyUSrRdIXnt73VhrPAx0fV44hgfmIVKjxMN9J1t5jySVkw==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "darwin"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/darwin-x64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/darwin-x64/-/darwin-x64-0.28.2.tgz",
      "integrity": "sha512-uq6suIWYP37qzGddBKPw5QEQPi6HiLGsO7UmkpfyaYNQ3D+rN6w6WfwH+nuqcGXWvawGwxOEroO4YGnFh95azw==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "darwin"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/freebsd-arm64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/freebsd-arm64/-/freebsd-arm64-0.28.2.tgz",
      "integrity": "sha512-n+I0BTSRIoy+d6RPKnEVwql5UwBJolytvY4mAOIEJorKlqgPII8ix6slVVrfZ5Tnj7glIZvloylbB/EJPMWEXw==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "freebsd"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/freebsd-x64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/freebsd-x64/-/freebsd-x64-0.28.2.tgz",
      "integrity": "sha512-78XJTJkvPs0kz2w61301PJjXl4g7q3JqiYMZ/M/yVI73EHBrCRTgkhu9oqG7vPqq+a/yadEW8aD+agKlk5xrmg==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "freebsd"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-arm": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-arm/-/linux-arm-0.28.2.tgz",
      "integrity": "sha512-XlDnu2q5yoqems+xay6wSAcg9DDD7K9RLKZEBOMZm3ckNpJBvOX20tSfby8KfrrhINDyv9V2YVZKY/SpoGJI8w==",
      "cpu": [
        "arm"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-arm64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-arm64/-/linux-arm64-0.28.2.tgz",
      "integrity": "sha512-pW4AC0P3it8c7do9MVM4p51FzHzdM/TZrerurgRcHJ2WTa1VQ1CIq18xncfpBJw4ojkiZZrKW2yIBWBP92j6Ug==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-ia32": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-ia32/-/linux-ia32-0.28.2.tgz",
      "integrity": "sha512-CYbnj78HsIeA+DhgUKgFCfvNsTHFhMMrinUrMZpDXJXKN8T3XViTZ/+wtHeVxEWY8ewSzTFN+nRmSwO2tZaLUQ==",
      "cpu": [
        "ia32"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-loong64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-loong64/-/linux-loong64-0.28.2.tgz",
      "integrity": "sha512-buwkd8nsph4R+ajRvw0qM5Hja/TXQow3ptzWO2EbG/cqcIkHloRrdlBtQlshyYGTNFvfkfJ5tpPLVkY4DtsPfQ==",
      "cpu": [
        "loong64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-mips64el": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-mips64el/-/linux-mips64el-0.28.2.tgz",
      "integrity": "sha512-ZVykbDyk7519VwiNb9Lcj9m8XM6v5V9uKPvrEMkkEedVewf+0itkhahp4HDpgERXhwLRpWFypsGbG/J8s0QjJA==",
      "cpu": [
        "mips64el"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-ppc64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-ppc64/-/linux-ppc64-0.28.2.tgz",
      "integrity": "sha512-CAXl+Dtd9UUuJd8pKKdwh6MLm3MUMiqMPmhZ3tTSXPqfyQ3vDl6R5hZdZ/kYojK4ofXtdfSv1tFq8XzWx3heNQ==",
      "cpu": [
        "ppc64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-riscv64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-riscv64/-/linux-riscv64-0.28.2.tgz",
      "integrity": "sha512-GeXCej4IQtU1B+QlDV8W/RRvbzI3O/Stss+/bCXv4lZls5WGRtu2a+3JkA3i4qIUlMXpcHebWpF8AkJhATowuA==",
      "cpu": [
        "riscv64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-s390x": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-s390x/-/linux-s390x-0.28.2.tgz",
      "integrity": "sha512-3H1weTYZPxt/WOhByszQZybS9w5lKzUn1FDMsgEChbHWQwHYQQRfBxgCcZvPhjHfKyJjIievvMmEUawJrdY9Dg==",
      "cpu": [
        "s390x"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/linux-x64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/linux-x64/-/linux-x64-0.28.2.tgz",
      "integrity": "sha512-4xTZr1FUmSoQW4XIWmit3tzQrUTZM+N3P0XV8xROKYF50XfI7xeO90+1bZvNwxIufQ9hDQVRJH5YhgPVF8A/HQ==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/netbsd-arm64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/netbsd-arm64/-/netbsd-arm64-0.28.2.tgz",
      "integrity": "sha512-sSATRjPeDBg3pdgHoQfoYBob11Kk1FGa9lui5RIHZCoCkJa9QKlvl3/vKz2usCmYYjs7ymJR/2Nnsqe+Hjt5nw==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "netbsd"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/netbsd-x64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/netbsd-x64/-/netbsd-x64-0.28.2.tgz",
      "integrity": "sha512-lqnzCV+mM0gIADaKihiCg6ifgfU2L3h5E33rNQBN1Y4MaVGnzryzmvvf7UHxprpQdE8hpqLolJ9Rl+SkIRDpyw==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "netbsd"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/openbsd-arm64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/openbsd-arm64/-/openbsd-arm64-0.28.2.tgz",
      "integrity": "sha512-AL2qJILH7lNjrDmCQDvdxMfAUIv8KMNZOvrwAQ8i8//ntL9FflhOyMJ8OZSMBb8/AWXe3/5v5S20y3zCoZWKoQ==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "openbsd"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/openbsd-x64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/openbsd-x64/-/openbsd-x64-0.28.2.tgz",
      "integrity": "sha512-QtiuPytchRyC4rwUKhexJdQKvDuZ6hWloi3igqPQNUJCS1/v9EiO3UTOXR6A3FoMo4fnAKbWJdqaIwhOzh8qEw==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "openbsd"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/openharmony-arm64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/openharmony-arm64/-/openharmony-arm64-0.28.2.tgz",
      "integrity": "sha512-WkhYDmpTjLvGlScA1rwjRUmhl4k8oXR3cIbtqWmELgU/dFeHHlEllxDvdWcNJV9rbzCexB5vz8gtNewWLgCT7Q==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "openharmony"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/sunos-x64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/sunos-x64/-/sunos-x64-0.28.2.tgz",
      "integrity": "sha512-GPMSkTOtMnv2U2F8gxe4Io6qmVs+YKyp832Etqqxr0hFngmXQ3rzwytelm3GIn7T4VviRUlf3sOgBOiTdvaf7g==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "sunos"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/win32-arm64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/win32-arm64/-/win32-arm64-0.28.2.tgz",
      "integrity": "sha512-PIhhEkE9uPBleRBrQEJpUn7MBnibZzbGzYWPmY3x+YoVg/95zbjB4CxPPOQ8l5tYYM4mMaCthF8/1DIfBQQyWQ==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "win32"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/win32-ia32": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/win32-ia32/-/win32-ia32-0.28.2.tgz",
      "integrity": "sha512-YmJbfTlvU7Sdn9BB+4PRES4oB6pxgS37MAONj+hBr/cpXS1aBPKXxNnDbu+QCWPj0o9dgyxeq79g6c5P8KeuYA==",
      "cpu": [
        "ia32"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "win32"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@esbuild/win32-x64": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/@esbuild/win32-x64/-/win32-x64-0.28.2.tgz",
      "integrity": "sha512-5ebpxr3nWMzrL/rnUI755Jkuee0bHL/Gq0WTF9lvcpv73wAp5eu8MfBUgWK9bhWvZjj7yX8etf/8tI8Ney695g==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "win32"
      ],
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@jridgewell/sourcemap-codec": {
      "version": "1.6.0",
      "resolved": "https://registry.npmjs.org/@jridgewell/sourcemap-codec/-/sourcemap-codec-1.6.0.tgz",
      "integrity": "sha512-T7jf+5zgsZHwNJ4lvQ7/aezbyk0nNX+zJVWpmHA7VYsEx7a7qr5Rg5IbtJFqkgze5Y2sruq1RUY8Q837Od7iFw==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/@rollup/rollup-android-arm-eabi": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-android-arm-eabi/-/rollup-android-arm-eabi-4.69.1.tgz",
      "integrity": "sha512-sCxEAuzIiiqKvOqniRjG7hA5XdxnjGI75fizhb8WoycNP+HIKtO/BQGtVCxtlWZD8+xI+WvtHYXKDiwlf8skDg==",
      "cpu": [
        "arm"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "android"
      ]
    },
    "node_modules/@rollup/rollup-android-arm64": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-android-arm64/-/rollup-android-arm64-4.69.1.tgz",
      "integrity": "sha512-jXds5O/FbKFEblo7pZzaiqJk8mK0A2jH3sxZy0t8XyyGT0L6NGPkURBlCySOQj7usO7o8F1oeKdcGISQjIC4rA==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "android"
      ]
    },
    "node_modules/@rollup/rollup-android-x64": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-android-x64/-/rollup-android-x64-4.69.1.tgz",
      "integrity": "sha512-OsNys8AqzoeyfCCHxB8yyOGOlg2IsCqB6jZG3V7lP1k42n96+D/5weBUxAfDr4F9VgvDaT1KQZCpCokw4n6+pw==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "android"
      ]
    },
    "node_modules/@rollup/rollup-darwin-arm64": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-darwin-arm64/-/rollup-darwin-arm64-4.69.1.tgz",
      "integrity": "sha512-lMId5BFhUyDt/PsbeNkuU5mRz8pT8z3uH7UEVNEognzAcCeURGE6wPHCYDGJxk26DEs+hMLgHorbcAVKGctCNg==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "darwin"
      ]
    },
    "node_modules/@rollup/rollup-darwin-x64": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-darwin-x64/-/rollup-darwin-x64-4.69.1.tgz",
      "integrity": "sha512-LXGbkadbp+YtMyeFz4+OUtEU9jJs/DFtlWb6+xXig1OnM6UQBmHAO1TxKsO1prbWB8/bKzGZl0dusz3hdASZxg==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "darwin"
      ]
    },
    "node_modules/@rollup/rollup-freebsd-arm64": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-freebsd-arm64/-/rollup-freebsd-arm64-4.69.1.tgz",
      "integrity": "sha512-1TqVjgaRHdf9Lt8VDUrGGp0jnRcDPz+bQzXinLec8b45HdE+xhMWQCfL69aLhGZcPGXLQ/d5GW0Hubl/7CSSzQ==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "freebsd"
      ]
    },
    "node_modules/@rollup/rollup-freebsd-x64": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-freebsd-x64/-/rollup-freebsd-x64-4.69.1.tgz",
      "integrity": "sha512-BiHfDJHCa2esEDIOJCI2uyakP8Ln9iaUrKdVb0+nUMWXcaoTvJT5ZURhe86pVp8G7QQ3iNQfHWOfBDLJeOZVgQ==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "freebsd"
      ]
    },
    "node_modules/@rollup/rollup-linux-arm-gnueabihf": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-arm-gnueabihf/-/rollup-linux-arm-gnueabihf-4.69.1.tgz",
      "integrity": "sha512-/JYdUwNaWv+qFZEtxBUrbM5eiJx1DplFtTqN0Buc9gdOJBw7aKX5vqpCk4823BoLP0s4A9DYg2qEhOZDwsw/Lg==",
      "cpu": [
        "arm"
      ],
      "dev": true,
      "libc": [
        "glibc"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-arm-musleabihf": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-arm-musleabihf/-/rollup-linux-arm-musleabihf-4.69.1.tgz",
      "integrity": "sha512-7AATkTU0K8z8sIguTsUKO2i7OL8Q/r//1FfWxtwE5c6CzoIp03k0LP9JAAjXl7L520jbWt7TcnJ897e1XBumYw==",
      "cpu": [
        "arm"
      ],
      "dev": true,
      "libc": [
        "musl"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-arm64-gnu": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-arm64-gnu/-/rollup-linux-arm64-gnu-4.69.1.tgz",
      "integrity": "sha512-fgcL+1NuR6sc1W48xMoDe0wyAWGrbMazJr0XWkr2HmFf4RX/D5nI7H6qx63juiJd3h72qfxIXaLHcTszMq1XxQ==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "libc": [
        "glibc"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-arm64-musl": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-arm64-musl/-/rollup-linux-arm64-musl-4.69.1.tgz",
      "integrity": "sha512-QEQcLTo84tZ1Z9s8vwuCT9KsQmxy+WGBssFTZU8BODHR4f9uywy0R7veeAipnY9JPAI+V45ZDJ89ceoYLLX4SA==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "libc": [
        "musl"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-loong64-gnu": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-loong64-gnu/-/rollup-linux-loong64-gnu-4.69.1.tgz",
      "integrity": "sha512-102cDq5JJvbxdtUDb5LwzOEjq0yStgKHda9SEg3d33oZGC5xkNIdLKUDqYGtR1SJN1vGV3QtQiBxUZdNopC1Hw==",
      "cpu": [
        "loong64"
      ],
      "dev": true,
      "libc": [
        "glibc"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-loong64-musl": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-loong64-musl/-/rollup-linux-loong64-musl-4.69.1.tgz",
      "integrity": "sha512-u3Stzh5CjPKmLnrdCoxk6EALdkAlxic6TSvgl/+VWMUgdOw12iq1FtTlmbDkxsZKmyKz/c/MxW5Qjqbf8oz+nw==",
      "cpu": [
        "loong64"
      ],
      "dev": true,
      "libc": [
        "musl"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-ppc64-gnu": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-ppc64-gnu/-/rollup-linux-ppc64-gnu-4.69.1.tgz",
      "integrity": "sha512-swxB3KVxsUisFEIltDUi9TzdfeJcDfK+UPAtSwYMxL2Vb66GenjayIMkwZ/63E6c/YXXLlD5XWrAlvQwzwVopg==",
      "cpu": [
        "ppc64"
      ],
      "dev": true,
      "libc": [
        "glibc"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-ppc64-musl": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-ppc64-musl/-/rollup-linux-ppc64-musl-4.69.1.tgz",
      "integrity": "sha512-PjZLbzl5r+nzSwxqY01lTxB3BjfsuExdBmBGKR1ZVZkXGaYSovLtfMmWzmUid6wmfJB8kXAkBruNxZ3TsSNQ9w==",
      "cpu": [
        "ppc64"
      ],
      "dev": true,
      "libc": [
        "musl"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-riscv64-gnu": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-riscv64-gnu/-/rollup-linux-riscv64-gnu-4.69.1.tgz",
      "integrity": "sha512-jfxumKunDjw0loeYY8UROvqlHj387mi+uTX17GNoJW6tNVR27Bsdo5tFT+DuK3gwVSTqRbLiI8WdeQ9ToBo/rQ==",
      "cpu": [
        "riscv64"
      ],
      "dev": true,
      "libc": [
        "glibc"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-riscv64-musl": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-riscv64-musl/-/rollup-linux-riscv64-musl-4.69.1.tgz",
      "integrity": "sha512-mAq8rMA5WzZR3SssDWsYuytH+N81PN8QajlkX9fMz6HVJk8V3oYTchtsM9XLLCmg8h3/ApKo+X64+HQbOjWxyA==",
      "cpu": [
        "riscv64"
      ],
      "dev": true,
      "libc": [
        "musl"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-s390x-gnu": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-s390x-gnu/-/rollup-linux-s390x-gnu-4.69.1.tgz",
      "integrity": "sha512-pRZh+DrTUS83CYGLDkAFX9QigC9C2AwCQ93jxcZfq17W6F99LuUqwFHA9AhgZcpV9mg+2L1DiSlpX4vh/jU2jg==",
      "cpu": [
        "s390x"
      ],
      "dev": true,
      "libc": [
        "glibc"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-x64-gnu": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-x64-gnu/-/rollup-linux-x64-gnu-4.69.1.tgz",
      "integrity": "sha512-Kbm4FoPozFvVHKMXzvgorwSMy7wdA2mDY/dk3gsoHNxmNz9cslSmxf1V3KgvT99v62MNOqUYS+3ospRZ2l+hoA==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "libc": [
        "glibc"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-linux-x64-musl": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-linux-x64-musl/-/rollup-linux-x64-musl-4.69.1.tgz",
      "integrity": "sha512-RNstQiIU1ViUIrrK9irG/jA3TD2w9o9OCgcavyR0GyzM9B6KvqbCc2tnSfwY5q0f6rS2ZWpe74tZX3Q7iAsCpg==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "libc": [
        "musl"
      ],
      "license": "MIT",
      "optional": true,
      "os": [
        "linux"
      ]
    },
    "node_modules/@rollup/rollup-openbsd-x64": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-openbsd-x64/-/rollup-openbsd-x64-4.69.1.tgz",
      "integrity": "sha512-tpm4c2fYArjIFYQlhXzchMT8ex9egIZuqa8L68YLIOPsPOA7Q+h+vU6Y6yf/asODtPToSJGDtUYNELPx56YsTg==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "openbsd"
      ]
    },
    "node_modules/@rollup/rollup-openharmony-arm64": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-openharmony-arm64/-/rollup-openharmony-arm64-4.69.1.tgz",
      "integrity": "sha512-bTk0Q4MazBUJiAatuiB94cxEsh1R6SdBG8W7lxUQEoYoI+lrZK2173lImxWa1hZ8SGXCnN4TASxQj8Q5iqdGaw==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "openharmony"
      ]
    },
    "node_modules/@rollup/rollup-win32-arm64-msvc": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-win32-arm64-msvc/-/rollup-win32-arm64-msvc-4.69.1.tgz",
      "integrity": "sha512-bUDnKDQTlUWAZ+FME2Tn6MoEW2xmcfROZrqr0BKSTL4lXfepqNI0aXZVFuQb4P1KzUHnOPNesSjjALzY/fZWGg==",
      "cpu": [
        "arm64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "win32"
      ]
    },
    "node_modules/@rollup/rollup-win32-ia32-msvc": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-win32-ia32-msvc/-/rollup-win32-ia32-msvc-4.69.1.tgz",
      "integrity": "sha512-jEkve8EoQY2CB8W99GM4bbi1/aAncAOIgd/d2uCf2bE1wReqyvEz11rvuq5CkXsh3MfWNF6yFVBCQRz6Do53jw==",
      "cpu": [
        "ia32"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "win32"
      ]
    },
    "node_modules/@rollup/rollup-win32-x64-gnu": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-win32-x64-gnu/-/rollup-win32-x64-gnu-4.69.1.tgz",
      "integrity": "sha512-xdR6tc+o1eH1EhG0dSZECD2NVGmdZE9Xobw0Fbw+K0HiiN4ZIxNbvbcsGRJjtX9cc/wRyudPKFw9n/uuRi/eYw==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "win32"
      ]
    },
    "node_modules/@rollup/rollup-win32-x64-msvc": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/@rollup/rollup-win32-x64-msvc/-/rollup-win32-x64-msvc-4.69.1.tgz",
      "integrity": "sha512-cD0egoYNA3Lx+HH+Eo76kr9aBvgd46fCKRU77BHIJCR2dMs01YD6HPpjUDiLc5ssdXhYQGEHt5PGn6oltVTL9Q==",
      "cpu": [
        "x64"
      ],
      "dev": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "win32"
      ]
    },
    "node_modules/@types/chai": {
      "version": "5.2.3",
      "resolved": "https://registry.npmjs.org/@types/chai/-/chai-5.2.3.tgz",
      "integrity": "sha512-Mw558oeA9fFbv65/y4mHtXDs9bPnFMZAL/jxdPFUpOHHIXX91mcgEHbS5Lahr+pwZFR8A7GQleRWeI6cGFC2UA==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@types/deep-eql": "*",
        "assertion-error": "^2.0.1"
      }
    },
    "node_modules/@types/deep-eql": {
      "version": "4.0.2",
      "resolved": "https://registry.npmjs.org/@types/deep-eql/-/deep-eql-4.0.2.tgz",
      "integrity": "sha512-c9h9dVVMigMPc4bwTvC5dxqtqJZwQPePsWjPlpSOnojbor6pGqdk541lfA7AqFQr5pB1BRdq0juY9db81BwyFw==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/@types/estree": {
      "version": "1.0.11",
      "resolved": "https://registry.npmjs.org/@types/estree/-/estree-1.0.11.tgz",
      "integrity": "sha512-YBdNe5JcjYR0sPhJW1QIeRCmI11YhYvaRuGCs9+WCeTTb+Yhb2BE2XMe5/wAqF10FK5g3+q1PDhQABfT7aX0gg==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/@vitest/expect": {
      "version": "3.2.7",
      "resolved": "https://registry.npmjs.org/@vitest/expect/-/expect-3.2.7.tgz",
      "integrity": "sha512-E8eBXaKibuvH2pSZErOjdVb5vF4PbKYcrnluBTYxEk1l/VhhwZg1kZQsdtjq+CsF5CFydf2Rdkz7jDHKSisi3w==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@types/chai": "^5.2.2",
        "@vitest/spy": "3.2.7",
        "@vitest/utils": "3.2.7",
        "chai": "^5.2.0",
        "tinyrainbow": "^2.0.0"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      }
    },
    "node_modules/@vitest/mocker": {
      "version": "3.2.7",
      "resolved": "https://registry.npmjs.org/@vitest/mocker/-/mocker-3.2.7.tgz",
      "integrity": "sha512-Trr0hYO9CM3Wj6ksWHRhK9IZpIY6wTMO5u/MqXurMxT57sWBaOPEtP3Oq60ihZuh5JsiagKfz95OcxdEP6dBrA==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@vitest/spy": "3.2.7",
        "estree-walker": "^3.0.3",
        "magic-string": "^0.30.17"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      },
      "peerDependencies": {
        "msw": "^2.4.9",
        "vite": "^5.0.0 || ^6.0.0 || ^7.0.0-0"
      },
      "peerDependenciesMeta": {
        "msw": {
          "optional": true
        },
        "vite": {
          "optional": true
        }
      }
    },
    "node_modules/@vitest/pretty-format": {
      "version": "3.2.7",
      "resolved": "https://registry.npmjs.org/@vitest/pretty-format/-/pretty-format-3.2.7.tgz",
      "integrity": "sha512-KUHlwqVu0sRlhCdyPdQ/wBoTfRahjUky1MubOmYw9fWfIZy1gNoHpuaaQBPAaMaVYdQYHJLurzj8ECCj5OwTqA==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "tinyrainbow": "^2.0.0"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      }
    },
    "node_modules/@vitest/runner": {
      "version": "3.2.7",
      "resolved": "https://registry.npmjs.org/@vitest/runner/-/runner-3.2.7.tgz",
      "integrity": "sha512-sB9y4ovltoQP+WaUPwmSxO9WIg9Ig694Di5PalVPsYHklAdE027mehpWF2SQSVq+k6sFgaivbTjTJwZLSHbedA==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@vitest/utils": "3.2.7",
        "pathe": "^2.0.3",
        "strip-literal": "^3.0.0"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      }
    },
    "node_modules/@vitest/snapshot": {
      "version": "3.2.7",
      "resolved": "https://registry.npmjs.org/@vitest/snapshot/-/snapshot-3.2.7.tgz",
      "integrity": "sha512-7C+MwShwtBSI5Buwoyg3s/iY1eHL9PKAf+O1wVh/TdnjXUtkoL/9YQtre90i4MtNXM6edP1wJ2zOBpfCyhIS7g==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@vitest/pretty-format": "3.2.7",
        "magic-string": "^0.30.17",
        "pathe": "^2.0.3"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      }
    },
    "node_modules/@vitest/spy": {
      "version": "3.2.7",
      "resolved": "https://registry.npmjs.org/@vitest/spy/-/spy-3.2.7.tgz",
      "integrity": "sha512-Q2eQGI6d2L/hBtZ0qNuKcAGid68XK6cv1xsoaIma6PaJhHPoqcEJhYpXZ/5myCMqkNgtP6UKuBhbc0nHKnrkuQ==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "tinyspy": "^4.0.3"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      }
    },
    "node_modules/@vitest/utils": {
      "version": "3.2.7",
      "resolved": "https://registry.npmjs.org/@vitest/utils/-/utils-3.2.7.tgz",
      "integrity": "sha512-x6BDOd7dyo3PFLY3I9/HJ25X/6OurhGXk2/B9gOZNPF7XDVjeBK4k01lQE5uvDpbuheErh91qYuE1E2OEjK3Rw==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@vitest/pretty-format": "3.2.7",
        "loupe": "^3.1.4",
        "tinyrainbow": "^2.0.0"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      }
    },
    "node_modules/assertion-error": {
      "version": "2.0.1",
      "resolved": "https://registry.npmjs.org/assertion-error/-/assertion-error-2.0.1.tgz",
      "integrity": "sha512-Izi8RQcffqCeNVgFigKli1ssklIbpHnCYc6AknXGYoB6grJqyeby7jv12JUQgmTAnIDnbck1uxksT4dzN3PWBA==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">=12"
      }
    },
    "node_modules/cac": {
      "version": "6.7.14",
      "resolved": "https://registry.npmjs.org/cac/-/cac-6.7.14.tgz",
      "integrity": "sha512-b6Ilus+c3RrdDk+JhLKUAQfzzgLEPy6wcXqS7f/xe1EETvsDP6GORG7SFuOs6cID5YkqchW/LXZbX5bc8j7ZcQ==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">=8"
      }
    },
    "node_modules/chai": {
      "version": "5.3.3",
      "resolved": "https://registry.npmjs.org/chai/-/chai-5.3.3.tgz",
      "integrity": "sha512-4zNhdJD/iOjSH0A05ea+Ke6MU5mmpQcbQsSOkgdaUMJ9zTlDTD/GYlwohmIE2u0gaxHYiVHEn1Fw9mZ/ktJWgw==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "assertion-error": "^2.0.1",
        "check-error": "^2.1.1",
        "deep-eql": "^5.0.1",
        "loupe": "^3.1.0",
        "pathval": "^2.0.0"
      },
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/check-error": {
      "version": "2.1.3",
      "resolved": "https://registry.npmjs.org/check-error/-/check-error-2.1.3.tgz",
      "integrity": "sha512-PAJdDJusoxnwm1VwW07VWwUN1sl7smmC3OKggvndJFadxxDRyFJBX/ggnu/KE4kQAB7a3Dp8f/YXC1FlUprWmA==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">= 16"
      }
    },
    "node_modules/debug": {
      "version": "4.4.3",
      "resolved": "https://registry.npmjs.org/debug/-/debug-4.4.3.tgz",
      "integrity": "sha512-RGwwWnwQvkVfavKVt22FGLw+xYSdzARwm0ru6DhTVA3umU5hZc28V3kO4stgYryrTlLpuvgI9GiijltAjNbcqA==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "ms": "^2.1.3"
      },
      "engines": {
        "node": ">=6.0"
      },
      "peerDependenciesMeta": {
        "supports-color": {
          "optional": true
        }
      }
    },
    "node_modules/deep-eql": {
      "version": "5.0.2",
      "resolved": "https://registry.npmjs.org/deep-eql/-/deep-eql-5.0.2.tgz",
      "integrity": "sha512-h5k/5U50IJJFpzfL6nO9jaaumfjO/f2NjK/oYB2Djzm4p9L+3T9qWpZqZ2hAbLPuuYq9wrU08WQyBTL5GbPk5Q==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">=6"
      }
    },
    "node_modules/es-module-lexer": {
      "version": "1.7.0",
      "resolved": "https://registry.npmjs.org/es-module-lexer/-/es-module-lexer-1.7.0.tgz",
      "integrity": "sha512-jEQoCwk8hyb2AZziIOLhDqpm5+2ww5uIE6lkO/6jcOCusfk6LhMHpXXfBLXTZ7Ydyt0j4VoUQv6uGNYbdW+kBA==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/esbuild": {
      "version": "0.28.2",
      "resolved": "https://registry.npmjs.org/esbuild/-/esbuild-0.28.2.tgz",
      "integrity": "sha512-HKVLS8dvII+xoKW9kmqxbRKrnWEXfJJr/FZhhJmiqIB0e053QNYFqOBouTMO/k5sID4MvCiUCvv8b9M4h32wIA==",
      "dev": true,
      "hasInstallScript": true,
      "license": "MIT",
      "bin": {
        "esbuild": "bin/esbuild"
      },
      "engines": {
        "node": ">=18"
      },
      "optionalDependencies": {
        "@esbuild/aix-ppc64": "0.28.2",
        "@esbuild/android-arm": "0.28.2",
        "@esbuild/android-arm64": "0.28.2",
        "@esbuild/android-x64": "0.28.2",
        "@esbuild/darwin-arm64": "0.28.2",
        "@esbuild/darwin-x64": "0.28.2",
        "@esbuild/freebsd-arm64": "0.28.2",
        "@esbuild/freebsd-x64": "0.28.2",
        "@esbuild/linux-arm": "0.28.2",
        "@esbuild/linux-arm64": "0.28.2",
        "@esbuild/linux-ia32": "0.28.2",
        "@esbuild/linux-loong64": "0.28.2",
        "@esbuild/linux-mips64el": "0.28.2",
        "@esbuild/linux-ppc64": "0.28.2",
        "@esbuild/linux-riscv64": "0.28.2",
        "@esbuild/linux-s390x": "0.28.2",
        "@esbuild/linux-x64": "0.28.2",
        "@esbuild/netbsd-arm64": "0.28.2",
        "@esbuild/netbsd-x64": "0.28.2",
        "@esbuild/openbsd-arm64": "0.28.2",
        "@esbuild/openbsd-x64": "0.28.2",
        "@esbuild/openharmony-arm64": "0.28.2",
        "@esbuild/sunos-x64": "0.28.2",
        "@esbuild/win32-arm64": "0.28.2",
        "@esbuild/win32-ia32": "0.28.2",
        "@esbuild/win32-x64": "0.28.2"
      }
    },
    "node_modules/estree-walker": {
      "version": "3.0.3",
      "resolved": "https://registry.npmjs.org/estree-walker/-/estree-walker-3.0.3.tgz",
      "integrity": "sha512-7RUKfXgSMMkzt6ZuXmqapOurLGPPfgj6l9uRZ7lRGolvk0y2yocc35LdcxKC5PQZdn2DMqioAQ2NoWcrTKmm6g==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@types/estree": "^1.0.0"
      }
    },
    "node_modules/expect-type": {
      "version": "1.4.0",
      "resolved": "https://registry.npmjs.org/expect-type/-/expect-type-1.4.0.tgz",
      "integrity": "sha512-KfYbmpRm0VbLjEvVa9yGwCi9GI34xvi7A/HXYWQO65CSD2u3MczUJSuwXKFIxlGsgBQizV9q5J9NHj4VG0n+pA==",
      "dev": true,
      "license": "Apache-2.0",
      "engines": {
        "node": ">=12.0.0"
      }
    },
    "node_modules/fdir": {
      "version": "6.5.0",
      "resolved": "https://registry.npmjs.org/fdir/-/fdir-6.5.0.tgz",
      "integrity": "sha512-tIbYtZbucOs0BRGqPJkshJUYdL+SDH7dVM8gjy+ERp3WAUjLEFJE+02kanyHtwjWOnwrKYBiwAmM0p4kLJAnXg==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">=12.0.0"
      },
      "peerDependencies": {
        "picomatch": "^3 || ^4"
      },
      "peerDependenciesMeta": {
        "picomatch": {
          "optional": true
        }
      }
    },
    "node_modules/fsevents": {
      "version": "2.3.3",
      "resolved": "https://registry.npmjs.org/fsevents/-/fsevents-2.3.3.tgz",
      "integrity": "sha512-5xoDfX+fL7faATnagmWPpbFtwh/R77WmMMqqHGS65C3vvB0YHrgF+B1YmZ3441tMj5n63k0212XNoJwzlhffQw==",
      "dev": true,
      "hasInstallScript": true,
      "license": "MIT",
      "optional": true,
      "os": [
        "darwin"
      ],
      "engines": {
        "node": "^8.16.0 || ^10.6.0 || >=11.0.0"
      }
    },
    "node_modules/js-tokens": {
      "version": "9.0.1",
      "resolved": "https://registry.npmjs.org/js-tokens/-/js-tokens-9.0.1.tgz",
      "integrity": "sha512-mxa9E9ITFOt0ban3j6L5MpjwegGz6lBQmM1IJkWeBZGcMxto50+eWdjC/52xDbS2vy0k7vIMK0Fe2wfL9OQSpQ==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/loupe": {
      "version": "3.2.1",
      "resolved": "https://registry.npmjs.org/loupe/-/loupe-3.2.1.tgz",
      "integrity": "sha512-CdzqowRJCeLU72bHvWqwRBBlLcMEtIvGrlvef74kMnV2AolS9Y8xUv1I0U/MNAWMhBlKIoyuEgoJ0t/bbwHbLQ==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/magic-string": {
      "version": "0.30.21",
      "resolved": "https://registry.npmjs.org/magic-string/-/magic-string-0.30.21.tgz",
      "integrity": "sha512-vd2F4YUyEXKGcLHoq+TEyCjxueSeHnFxyyjNp80yg0XV4vUhnDer/lvvlqM/arB5bXQN5K2/3oinyCRyx8T2CQ==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@jridgewell/sourcemap-codec": "^1.5.5"
      }
    },
    "node_modules/ms": {
      "version": "2.1.3",
      "resolved": "https://registry.npmjs.org/ms/-/ms-2.1.3.tgz",
      "integrity": "sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/nanoid": {
      "version": "3.3.20",
      "resolved": "https://registry.npmjs.org/nanoid/-/nanoid-3.3.20.tgz",
      "integrity": "sha512-uKdg2G3GNCKQn9byYOpxbGqrT2fGO5KRt5J/8b3pok8rT6qxGWF6hxMyJiEYtAf+FVyYuD9hRaDqX5uPFYJ4ZQ==",
      "dev": true,
      "funding": [
        {
          "type": "github",
          "url": "https://github.com/sponsors/ai"
        }
      ],
      "license": "MIT",
      "bin": {
        "nanoid": "bin/nanoid.cjs"
      },
      "engines": {
        "node": "^10 || ^12 || ^13.7 || ^14 || >=15.0.1"
      }
    },
    "node_modules/pathe": {
      "version": "2.0.3",
      "resolved": "https://registry.npmjs.org/pathe/-/pathe-2.0.3.tgz",
      "integrity": "sha512-WUjGcAqP1gQacoQe+OBJsFA7Ld4DyXuUIjZ5cc75cLHvJ7dtNsTugphxIADwspS+AraAUePCKrSVtPLFj/F88w==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/pathval": {
      "version": "2.0.1",
      "resolved": "https://registry.npmjs.org/pathval/-/pathval-2.0.1.tgz",
      "integrity": "sha512-//nshmD55c46FuFw26xV/xFAaB5HF9Xdap7HJBBnrKdAd6/GxDBaNA1870O79+9ueg61cZLSVc+OaFlfmObYVQ==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">= 14.16"
      }
    },
    "node_modules/picocolors": {
      "version": "1.1.1",
      "resolved": "https://registry.npmjs.org/picocolors/-/picocolors-1.1.1.tgz",
      "integrity": "sha512-xceH2snhtb5M9liqDsmEw56le376mTZkEX/jEb/RxNFyegNul7eNslCXP9FDj/Lcu0X8KEyMceP2ntpaHrDEVA==",
      "dev": true,
      "license": "ISC"
    },
    "node_modules/picomatch": {
      "version": "4.0.7",
      "resolved": "https://registry.npmjs.org/picomatch/-/picomatch-4.0.7.tgz",
      "integrity": "sha512-qcJu88Q2IWqJsDD529JKMdwGm/dvInW4HvQnRwiH9JtihJvzGOscDtHE3x1pBKeUOTysQ8kVmLnJ2kJu7yhcGA==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">=12"
      },
      "funding": {
        "url": "https://github.com/sponsors/jonschlinkert"
      }
    },
    "node_modules/postcss": {
      "version": "8.5.34",
      "resolved": "https://registry.npmjs.org/postcss/-/postcss-8.5.34.tgz",
      "integrity": "sha512-P1Qzj0XXZjMda74C7qiVnBG90UKNbyNUAOeQRBW8X63RsIMV57gevRqjnkELdwtZ/S2/uQFksJhmwuN8xShLPw==",
      "dev": true,
      "funding": [
        {
          "type": "opencollective",
          "url": "https://opencollective.com/postcss/"
        },
        {
          "type": "tidelift",
          "url": "https://tidelift.com/funding/github/npm/postcss"
        },
        {
          "type": "github",
          "url": "https://github.com/sponsors/ai"
        }
      ],
      "license": "MIT",
      "dependencies": {
        "nanoid": "^3.3.20",
        "picocolors": "^1.1.1",
        "source-map-js": "^1.2.4"
      },
      "engines": {
        "node": "^10 || ^12 || >=14"
      }
    },
    "node_modules/rollup": {
      "version": "4.69.1",
      "resolved": "https://registry.npmjs.org/rollup/-/rollup-4.69.1.tgz",
      "integrity": "sha512-vWe2JWir6FmmYA78Af6xZABpkYGvuKcgy6gZuOxa7PXNayPQ/lJqkqUgeiZelX8q2Djgu5XKP0qk77y0WXn2JQ==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@types/estree": "^1.0.10"
      },
      "bin": {
        "rollup": "dist/bin/rollup"
      },
      "engines": {
        "node": ">=18.0.0",
        "npm": ">=8.0.0"
      },
      "optionalDependencies": {
        "@rollup/rollup-android-arm-eabi": "4.69.1",
        "@rollup/rollup-android-arm64": "4.69.1",
        "@rollup/rollup-android-x64": "4.69.1",
        "@rollup/rollup-darwin-arm64": "4.69.1",
        "@rollup/rollup-darwin-x64": "4.69.1",
        "@rollup/rollup-freebsd-arm64": "4.69.1",
        "@rollup/rollup-freebsd-x64": "4.69.1",
        "@rollup/rollup-linux-arm-gnueabihf": "4.69.1",
        "@rollup/rollup-linux-arm-musleabihf": "4.69.1",
        "@rollup/rollup-linux-arm64-gnu": "4.69.1",
        "@rollup/rollup-linux-arm64-musl": "4.69.1",
        "@rollup/rollup-linux-loong64-gnu": "4.69.1",
        "@rollup/rollup-linux-loong64-musl": "4.69.1",
        "@rollup/rollup-linux-ppc64-gnu": "4.69.1",
        "@rollup/rollup-linux-ppc64-musl": "4.69.1",
        "@rollup/rollup-linux-riscv64-gnu": "4.69.1",
        "@rollup/rollup-linux-riscv64-musl": "4.69.1",
        "@rollup/rollup-linux-s390x-gnu": "4.69.1",
        "@rollup/rollup-linux-x64-gnu": "4.69.1",
        "@rollup/rollup-linux-x64-musl": "4.69.1",
        "@rollup/rollup-openbsd-x64": "4.69.1",
        "@rollup/rollup-openharmony-arm64": "4.69.1",
        "@rollup/rollup-win32-arm64-msvc": "4.69.1",
        "@rollup/rollup-win32-ia32-msvc": "4.69.1",
        "@rollup/rollup-win32-x64-gnu": "4.69.1",
        "@rollup/rollup-win32-x64-msvc": "4.69.1",
        "fsevents": "~2.3.2"
      }
    },
    "node_modules/siginfo": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/siginfo/-/siginfo-2.0.0.tgz",
      "integrity": "sha512-ybx0WO1/8bSBLEWXZvEd7gMW3Sn3JFlW3TvX1nREbDLRNQNaeNN8WK0meBwPdAaOI7TtRRRJn/Es1zhrrCHu7g==",
      "dev": true,
      "license": "ISC"
    },
    "node_modules/source-map-js": {
      "version": "1.3.0",
      "resolved": "https://registry.npmjs.org/source-map-js/-/source-map-js-1.3.0.tgz",
      "integrity": "sha512-pdUVfIWcK0kCgK831ibqkZDcL7I9zljjOu0TQFnA+fiQ6y1CYqYB7RkTOHHO45FGMg5P/Mvk/+4ToQ7gAYAL5Q==",
      "dev": true,
      "license": "BSD-3-Clause",
      "engines": {
        "node": ">=6.0.0"
      }
    },
    "node_modules/stackback": {
      "version": "0.0.2",
      "resolved": "https://registry.npmjs.org/stackback/-/stackback-0.0.2.tgz",
      "integrity": "sha512-1XMJE5fQo1jGH6Y/7ebnwPOBEkIEnT4QF32d5R1+VXdXveM0IBMJt8zfaxX1P3QhVwrYe+576+jkANtSS2mBbw==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/std-env": {
      "version": "3.10.0",
      "resolved": "https://registry.npmjs.org/std-env/-/std-env-3.10.0.tgz",
      "integrity": "sha512-5GS12FdOZNliM5mAOxFRg7Ir0pWz8MdpYm6AY6VPkGpbA7ZzmbzNcBJQ0GPvvyWgcY7QAhCgf9Uy89I03faLkg==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/strip-literal": {
      "version": "3.1.0",
      "resolved": "https://registry.npmjs.org/strip-literal/-/strip-literal-3.1.0.tgz",
      "integrity": "sha512-8r3mkIM/2+PpjHoOtiAW8Rg3jJLHaV7xPwG+YRGrv6FP0wwk/toTpATxWYOW0BKdWwl82VT2tFYi5DlROa0Mxg==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "js-tokens": "^9.0.1"
      },
      "funding": {
        "url": "https://github.com/sponsors/antfu"
      }
    },
    "node_modules/tinybench": {
      "version": "2.9.0",
      "resolved": "https://registry.npmjs.org/tinybench/-/tinybench-2.9.0.tgz",
      "integrity": "sha512-0+DUvqWMValLmha6lr4kD8iAMK1HzV0/aKnCtWb9v9641TnP/MFb7Pc2bxoxQjTXAErryXVgUOfv2YqNllqGeg==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/tinyexec": {
      "version": "0.3.2",
      "resolved": "https://registry.npmjs.org/tinyexec/-/tinyexec-0.3.2.tgz",
      "integrity": "sha512-KQQR9yN7R5+OSwaK0XQoj22pwHoTlgYqmUscPYoknOoWCWfj/5/ABTMRi69FrKU5ffPVh5QcFikpWJI/P1ocHA==",
      "dev": true,
      "license": "MIT"
    },
    "node_modules/tinyglobby": {
      "version": "0.2.17",
      "resolved": "https://registry.npmjs.org/tinyglobby/-/tinyglobby-0.2.17.tgz",
      "integrity": "sha512-wXR/dYpcqKmfWpEdZjiKJOwCNFndD0DMnrW/cYjVGttEkBfVgcLFHoNrlj47mjOVic9yyNu65alsgF4NQyTa2g==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "fdir": "^6.5.0",
        "picomatch": "^4.0.4"
      },
      "engines": {
        "node": ">=12.0.0"
      },
      "funding": {
        "url": "https://github.com/sponsors/SuperchupuDev"
      }
    },
    "node_modules/tinypool": {
      "version": "1.1.1",
      "resolved": "https://registry.npmjs.org/tinypool/-/tinypool-1.1.1.tgz",
      "integrity": "sha512-Zba82s87IFq9A9XmjiX5uZA/ARWDrB03OHlq+Vw1fSdt0I+4/Kutwy8BP4Y/y/aORMo61FQ0vIb5j44vSo5Pkg==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": "^18.0.0 || >=20.0.0"
      }
    },
    "node_modules/tinyrainbow": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/tinyrainbow/-/tinyrainbow-2.0.0.tgz",
      "integrity": "sha512-op4nsTR47R6p0vMUUoYl/a+ljLFVtlfaXkLQmqfLR1qHma1h/ysYk4hEXZ880bf2CYgTskvTa/e196Vd5dDQXw==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">=14.0.0"
      }
    },
    "node_modules/tinyspy": {
      "version": "4.0.6",
      "resolved": "https://registry.npmjs.org/tinyspy/-/tinyspy-4.0.6.tgz",
      "integrity": "sha512-u8KszXvGfU68hVcZpRHKG28T0krMuv2G5nDhiHaMLen/gIuFEgIJhaJuO69qjnXg5paSrbPMFfx3brNuN8eVSg==",
      "dev": true,
      "license": "MIT",
      "engines": {
        "node": ">=14.0.0"
      }
    },
    "node_modules/vite": {
      "version": "7.3.8",
      "resolved": "https://registry.npmjs.org/vite/-/vite-7.3.8.tgz",
      "integrity": "sha512-3tTi78MAKhVk9h+YZVXMQ8POmneJuE97QUPAWtJghHzhH7BAyiqQOC2KZh1DWOsu/USB2cRXhznPByaabvYXfw==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "esbuild": "^0.27.0 || ^0.28.0",
        "fdir": "^6.5.0",
        "picomatch": "^4.0.3",
        "postcss": "^8.5.6",
        "rollup": "^4.43.0",
        "tinyglobby": "^0.2.15"
      },
      "bin": {
        "vite": "bin/vite.js"
      },
      "engines": {
        "node": "^20.19.0 || >=22.12.0"
      },
      "funding": {
        "url": "https://github.com/vitejs/vite?sponsor=1"
      },
      "optionalDependencies": {
        "fsevents": "~2.3.3"
      },
      "peerDependencies": {
        "@types/node": "^20.19.0 || >=22.12.0",
        "jiti": ">=1.21.0",
        "less": "^4.0.0",
        "lightningcss": "^1.21.0",
        "sass": "^1.70.0",
        "sass-embedded": "^1.70.0",
        "stylus": ">=0.54.8",
        "sugarss": "^5.0.0",
        "terser": "^5.16.0",
        "tsx": "^4.8.1",
        "yaml": "^2.4.2"
      },
      "peerDependenciesMeta": {
        "@types/node": {
          "optional": true
        },
        "jiti": {
          "optional": true
        },
        "less": {
          "optional": true
        },
        "lightningcss": {
          "optional": true
        },
        "sass": {
          "optional": true
        },
        "sass-embedded": {
          "optional": true
        },
        "stylus": {
          "optional": true
        },
        "sugarss": {
          "optional": true
        },
        "terser": {
          "optional": true
        },
        "tsx": {
          "optional": true
        },
        "yaml": {
          "optional": true
        }
      }
    },
    "node_modules/vite-node": {
      "version": "3.2.4",
      "resolved": "https://registry.npmjs.org/vite-node/-/vite-node-3.2.4.tgz",
      "integrity": "sha512-EbKSKh+bh1E1IFxeO0pg1n4dvoOTt0UDiXMd/qn++r98+jPO1xtJilvXldeuQ8giIB5IkpjCgMleHMNEsGH6pg==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "cac": "^6.7.14",
        "debug": "^4.4.1",
        "es-module-lexer": "^1.7.0",
        "pathe": "^2.0.3",
        "vite": "^5.0.0 || ^6.0.0 || ^7.0.0-0"
      },
      "bin": {
        "vite-node": "vite-node.mjs"
      },
      "engines": {
        "node": "^18.0.0 || ^20.0.0 || >=22.0.0"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      }
    },
    "node_modules/vitest": {
      "version": "3.2.7",
      "resolved": "https://registry.npmjs.org/vitest/-/vitest-3.2.7.tgz",
      "integrity": "sha512-KrxIJ62Fd89gfysR4WotlgZABiz2dqFPgqGzX7s+CwsqLFomRH7777ZcrOD6+WVAh7khPQP41A+BKbpcJFrdEg==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "@types/chai": "^5.2.2",
        "@vitest/expect": "3.2.7",
        "@vitest/mocker": "3.2.7",
        "@vitest/pretty-format": "^3.2.7",
        "@vitest/runner": "3.2.7",
        "@vitest/snapshot": "3.2.7",
        "@vitest/spy": "3.2.7",
        "@vitest/utils": "3.2.7",
        "chai": "^5.2.0",
        "debug": "^4.4.1",
        "expect-type": "^1.2.1",
        "magic-string": "^0.30.17",
        "pathe": "^2.0.3",
        "picomatch": "^4.0.2",
        "std-env": "^3.9.0",
        "tinybench": "^2.9.0",
        "tinyexec": "^0.3.2",
        "tinyglobby": "^0.2.14",
        "tinypool": "^1.1.1",
        "tinyrainbow": "^2.0.0",
        "vite": "^5.0.0 || ^6.0.0 || ^7.0.0-0",
        "vite-node": "3.2.4",
        "why-is-node-running": "^2.3.0"
      },
      "bin": {
        "vitest": "vitest.mjs"
      },
      "engines": {
        "node": "^18.0.0 || ^20.0.0 || >=22.0.0"
      },
      "funding": {
        "url": "https://opencollective.com/vitest"
      },
      "peerDependencies": {
        "@edge-runtime/vm": "*",
        "@types/debug": "^4.1.12",
        "@types/node": "^18.0.0 || ^20.0.0 || >=22.0.0",
        "@vitest/browser": "3.2.7",
        "@vitest/ui": "3.2.7",
        "happy-dom": "*",
        "jsdom": "*"
      },
      "peerDependenciesMeta": {
        "@edge-runtime/vm": {
          "optional": true
        },
        "@types/debug": {
          "optional": true
        },
        "@types/node": {
          "optional": true
        },
        "@vitest/browser": {
          "optional": true
        },
        "@vitest/ui": {
          "optional": true
        },
        "happy-dom": {
          "optional": true
        },
        "jsdom": {
          "optional": true
        }
      }
    },
    "node_modules/why-is-node-running": {
      "version": "2.3.0",
      "resolved": "https://registry.npmjs.org/why-is-node-running/-/why-is-node-running-2.3.0.tgz",
      "integrity": "sha512-hUrmaWBdVDcxvYqnyh09zunKzROWjbZTiNy8dBEjkS7ehEDQibXJ7XvlmtbwuTclUiIyN+CyXQD4Vmko8fNm8w==",
      "dev": true,
      "license": "MIT",
      "dependencies": {
        "siginfo": "^2.0.0",
        "stackback": "0.0.2"
      },
      "bin": {
        "why-is-node-running": "cli.js"
      },
      "engines": {
        "node": ">=8"
      }
    }
  }
}
```

## `breaker-tests/package.json`

```
{
  "name": "breaker-tests",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run --exclude 'load/**' --exclude 'manual/**'",
    "test:load": "vitest run load --testTimeout=180000",
    "selftest": "node helpers.selftest.ts",
    "test:dbstop": "vitest run manual"
  },
  "devDependencies": {
    "vitest": "^3.2.0"
  }
}
```

## `breaker-tests/routes.ts`

```
// API profile for the framework test kit (framework.test.ts, manual/db-stop.test.ts).
//
// TODO(test-breaker of job 1): fill PROFILE from docs/CONTRACT.md of the day.
// The maker cannot write here: the guard hook lets only breakers write breaker-tests/.
// While PROFILE is null, or a field is missing, every profile-dependent test FAILS with a
// clear message. Nothing is guessed and nothing is skipped (VERIFY.md §1, §5b).
// Fill PROFILE by editing the `= null` declaration in place. NEVER append a second
// `export const PROFILE`. The file must contain exactly one.
//
// Do not copy another spec's values. The two blocks at the end are EXAMPLES only.

import { api, setErrorShape, type Res } from "./helpers.ts";

export type ApiProfile = {
  /** Path prefix of the day's API: "" or "/api" (CONTRACT). Unknown-route probes use it. */
  prefix: string;
  /** Id type in paths (CONTRACT): "uuid" | "integer" | "code" (short string such as a short-link code). */
  idType: "uuid" | "integer" | "code";
  /** An id with the right format that does not exist (e.g. a random UUID, 999999999, "zzzzzzzz"). */
  missingId: string;
  /** An id with the WRONG format for idType, URL-safe (it is put in the path as is): e.g. "abc" for integer, "not-a-uuid" for uuid, "a.b" for a code. */
  badId: string;
  /** Status the CONTRACT assigns to a wrong-format id (e.g. 400 when the spec mandates 400 for malformed uuids). Filled by the job-1 test-breaker from docs/CONTRACT.md. Never default to 404. */
  malformedIdStatus: number;
  /** Status the CONTRACT assigns to a right-format id that does not exist. Optional; defaults to 404. */
  missingIdStatus?: number;
  /** Card C1 mode: "none" (no auth anywhere), "bearer" (token / roles, `Authorization: Bearer`) or "header"
   *  (a credential in a custom header such as X-Api-Key; the CONTRACT names it, cards/C1 §2). */
  auth: "none" | "bearer" | "header";
  /** Required when auth = "header": the header name from the CONTRACT (e.g. "X-Api-Key"). */
  headerName?: string;
  /** A GET route template with ":id". Long-id, enumeration and DB-stop probes use it. May be public. Never change `idRoute` to force auth coverage — use `authIdRoute`, or record NOT RUN. */
  idRoute: string;
  /** An id route that requires auth (for the token cases). Omit when no id route requires auth; the token cases are then NOT RUN with that reason, never FAIL. */
  authIdRoute?: string;
  /** A POST route that accepts a JSON body. Oversize / stalled body probes are sent here. */
  postRoute: string;
  /** A request whose body carries a string with a NUL byte (\u0000); the app must answer 400. */
  nulProbe: { method: string; path: string; body: Record<string, unknown>; auth: boolean };
  /** Required when auth = "bearer" or "header": a valid token / credential for a fresh random user (per the CONTRACT). */
  getToken?: () => Promise<string>;
  /** Reads the error code from an error body. Omit when the CONTRACT uses { error: { code, message } }. */
  errorCode?: (body: any) => string | undefined;
  /** Other methods the CONTRACT allows on idRoute's path (e.g. ["DELETE", "PATCH"]). Each gets the bad-id and missing-id probes. [] = GET only. */
  idRouteMethods?: string[];
  /** Card C2/C3 contention probe: run(i, token) sends the i-th of n parallel writes on ONE contended resource
   *  (partly overlapping where the spec has ranges). The kit asserts 0 × 5xx (only 2xx / 4xx).
   *  Tokens are created ONCE in beforeAll (in small batches — see framework.test.ts, D-25), never inside run().
   *  `token` is the credential from getToken() (or "" when auth is "none"); run() sends it as the CONTRACT requires.
   *  No contended write in the CONTRACT → { none: "<reason>" }: the test prints NOT RUN with that reason. */
  contended?: { n?: number; run: (i: number, token: string) => Promise<Res> } | { none: string };
  /** Routes that do NOT answer JSON on success (e.g. a 302 redirect). Each run() creates what it needs. */
  nonJson?: { name: string; run: () => Promise<Res>; status: number; header?: string }[];
};

export const PROFILE: ApiProfile | null = null;

/** Return the filled profile or throw a loud, explicit failure. Never skip, never guess. */
export function requireProfile(): ApiProfile {
  const p = PROFILE as ApiProfile | null;
  if (!p) {
    throw new Error(
      "breaker-tests/routes.ts is not filled: PROFILE is null. " +
        "The test-breaker of job 1 must fill it from docs/CONTRACT.md before these tests can pass.",
    );
  }
  const missing = (["prefix", "idType", "missingId", "badId", "malformedIdStatus", "auth", "idRoute", "postRoute", "nulProbe"] as const)
    .filter((k) => (p as any)[k] === undefined);
  if (missing.length) throw new Error(`routes.ts: PROFILE is missing ${missing.join(", ")}`);
  if (!p.idRoute.includes(":id")) throw new Error(`routes.ts: idRoute must contain ":id", got "${p.idRoute}"`);
  if (p.authIdRoute && !p.authIdRoute.includes(":id")) throw new Error(`routes.ts: authIdRoute must contain ":id", got "${p.authIdRoute}"`);
  if (p.auth !== "none" && !p.getToken) throw new Error(`routes.ts: auth is "${p.auth}" but getToken is missing`);
  if (p.auth === "header" && !p.headerName) throw new Error("routes.ts: auth is \"header\" but headerName is missing");
  if (p.errorCode) setErrorShape(p.errorCode);
  return p;
}

/** Auth options for a request: a bearer token, a custom-header credential, or nothing (auth = "none"). */
export async function authOpts(p: ApiProfile): Promise<{ token?: string; headers?: Record<string, string> }> {
  if (p.auth === "bearer") return { token: await p.getToken!() };
  if (p.auth === "header") return { headers: { [p.headerName!]: await p.getToken!() } };
  return {};
}

/** Substitute an id into a route template. */
export const withId = (route: string, id: string) => route.replace(":id", id);

// Keep `api` referenced so the examples below type-check when uncommented.
void api;

/* ---------------------------------------------------------------------------
 * EXAMPLE A (bearer auth, integer ids, /api prefix). Do not uncomment as-is on the day.
 *
 * import { uniqueName } from "./helpers.ts";
 * export const PROFILE: ApiProfile | null = {
 *   prefix: "/api", idType: "integer", missingId: "999999999", badId: "abc", auth: "bearer",
 *   idRoute: "/api/bookings/:id", postRoute: "/api/bookings",
 *   nulProbe: { method: "POST", path: "/api/users/register", body: { username: "a\u0000b", password: "secret123" }, auth: false },
 *   getToken: async () => {
 *     const username = uniqueName("fw"), password = "secret123";
 *     await api("POST", "/api/users/register", { username, password });
 *     return (await api("POST", "/api/users/login", { username, password })).body.token;
 *   },
 * };
 *
 * EXAMPLE B (no auth, short-code ids, no prefix, a 302 redirect route).
 *
 * export const PROFILE: ApiProfile | null = {
 *   prefix: "", idType: "code", missingId: "zzzzzzzz", badId: "a.b", auth: "none",
 *   idRoute: "/api/links/:id/stats", postRoute: "/api/shorten",
 *   nulProbe: { method: "POST", path: "/api/shorten", body: { url: "https://a.b/\u0000" }, auth: false },
 *   nonJson: [{ name: "redirect", status: 302, header: "location", run: async () => {
 *     const c = (await api("POST", "/api/shorten", { url: "https://example.com/x" })).body.code;
 *     return api("GET", `/${c}`);
 *   } }],
 * };
 * ------------------------------------------------------------------------- */
```

## `breaker-tests/vitest.config.ts`

```
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
```

## `tools/gemini-review.sh`

```
#!/usr/bin/env bash
# Second architecture reviewer via Gemini (Google API). Used by the architect agent at G1 and G2,
# only when work/STATUS.md says "External AI: allowed" (organizer gate D1).
#
# Usage:
#   bash tools/gemini-review.sh --check            # prints "Gemini API: ON" or "Gemini API: OFF", exit 0/1
#   bash tools/gemini-review.sh <file> [more files] # prints only the reply text
#
# The key GEMINI_AI_API is loaded from the repo-root .env inside this script's own process.
# The key is never printed. Any failure exits non-zero with a short reason on stderr; the
# architect then skips Gemini (and uses Opus if no reviewer answered).
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL="${GEMINI_MODEL:-gemini-4-neon}"

if [ -z "${GEMINI_AI_API:-}" ] && [ -f "$ROOT/.env" ]; then
  GEMINI_AI_API="$(sed -n -E 's/^[[:space:]]*(export[[:space:]]+)?GEMINI_AI_API=//p' "$ROOT/.env" | tail -n 1 | tr -d '\r' | sed -E "s/^[\"']//; s/[\"'][[:space:]]*$//")"
fi
export GEMINI_AI_API="${GEMINI_AI_API:-}"

if [ "${1:-}" = "--check" ]; then
  if [ -n "$GEMINI_AI_API" ]; then echo "Gemini API: ON"; exit 0; else echo "Gemini API: OFF"; exit 1; fi
fi
if [ $# -eq 0 ]; then echo "usage: bash tools/gemini-review.sh <file> [more files] | --check" >&2; exit 2; fi
if [ -z "$GEMINI_AI_API" ]; then echo "Gemini error: no GEMINI_AI_API" >&2; exit 3; fi
for f in "$@"; do [ -f "$f" ] || { echo "Gemini error: file not found: $f" >&2; exit 2; }; done

MODEL="$MODEL" REVIEW_PROMPT="$ROOT/tools/muse-prompt.md" python3 - "$@" <<'PY'
import json, os, sys, time, urllib.error, urllib.request
key = os.environ["GEMINI_AI_API"]
_p = os.environ.get("REVIEW_PROMPT", "")
if not os.path.isfile(_p):
    print("Gemini error: tools/muse-prompt.md missing (fixed review instruction)", file=sys.stderr); sys.exit(7)
text = open(_p, encoding="utf-8").read().strip()
for f in sys.argv[1:]:
    body = open(f, encoding="utf-8", errors="replace").read()
    lines = "\n".join(f"{n:>4}| {l}" for n, l in enumerate(body.splitlines(), 1))
    text += f"\n\n===== FILE: {f} (line numbers added) =====\n{lines}\n===== END FILE: {f} ====="
url = f"https://generativelanguage.googleapis.com/v1beta/models/{os.environ['MODEL']}:generateContent"
req_body = json.dumps({"contents": [{"role": "user", "parts": [{"text": text}]}]}).encode()
def fail(msg, code):
    print(f"Gemini error: {msg.replace(key, '***')}"[:300], file=sys.stderr); sys.exit(code)
resp = None
for attempt in range(3):
    req = urllib.request.Request(url, data=req_body, method="POST",
        headers={"x-goog-api-key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            resp = json.loads(r.read()); break
    except urllib.error.HTTPError as e:
        if e.code in (429, 503) and attempt < 2:
            time.sleep(10 * (attempt + 1)); continue
        fail(f"HTTP {e.code}", 4)
    except Exception as e:
        fail(f"{type(e).__name__}: {e}", 5)
if resp is None:
    fail("HTTP 429 after 2 retries", 4)
out = "\n".join(p.get("text", "") for c in resp.get("candidates", []) for p in c.get("content", {}).get("parts", []))
if not out.strip():
    fail("empty reply", 6)
print(out.strip())
PY
```

## `tools/muse-review.sh`

```
#!/usr/bin/env bash
# Architect review via Muse (Meta Model API). Used by the architect agent at G1 and G2.
#
# Usage:
#   bash tools/muse-review.sh --check            # prints "Muse API: ON" or "Muse API: OFF", exit 0/1
#   bash tools/muse-review.sh <file> [more files] # prints only the reply text (output_text)
#
# The key MUSE_AI_API is loaded from the repo-root .env inside this script's own process
# (a subshell of the caller). The key is never printed.
# Any failure (no key, 401, 404, 429 after 2 retries, over 120 s, empty reply) exits non-zero
# with a short reason on stderr; the architect then reviews with Opus using the same prompt.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL="muse-spark-1.3"   # never a -contributor model

if [ -z "${MUSE_AI_API:-}" ] && [ -f "$ROOT/.env" ]; then
  MUSE_AI_API="$(sed -n -E 's/^[[:space:]]*(export[[:space:]]+)?MUSE_AI_API=//p' "$ROOT/.env" | tail -n 1 | tr -d '\r' | sed -E "s/^[\"']//; s/[\"'][[:space:]]*$//")"
fi
export MUSE_AI_API="${MUSE_AI_API:-}"

if [ "${1:-}" = "--check" ]; then
  if [ -n "$MUSE_AI_API" ]; then echo "Muse API: ON"; exit 0; else echo "Muse API: OFF"; exit 1; fi
fi
if [ $# -eq 0 ]; then echo "usage: bash tools/muse-review.sh <file> [more files] | --check" >&2; exit 2; fi
if [ -z "$MUSE_AI_API" ]; then echo "Muse error: no MUSE_AI_API" >&2; exit 3; fi
for f in "$@"; do [ -f "$f" ] || { echo "Muse error: file not found: $f" >&2; exit 2; }; done

MODEL="$MODEL" MUSE_PROMPT="$ROOT/tools/muse-prompt.md" python3 - "$@" <<'PY'
import json, os, sys, time, urllib.error, urllib.request
key = os.environ["MUSE_AI_API"]
# Fixed review instruction first (tools/muse-prompt.md), so Muse reviews instead of acting as an orchestrator.
_p = os.environ.get("MUSE_PROMPT", "")
if not os.path.isfile(_p):
    print("Muse error: tools/muse-prompt.md missing (fixed review instruction)", file=sys.stderr); sys.exit(7)
text = open(_p, encoding="utf-8").read().strip()
for f in sys.argv[1:]:
    body = open(f, encoding="utf-8", errors="replace").read()
    lines = "\n".join(f"{n:>4}| {l}" for n, l in enumerate(body.splitlines(), 1))
    text += f"\n\n===== FILE: {f} (line numbers added) =====\n{lines}\n===== END FILE: {f} ====="
req_body = json.dumps({"model": os.environ["MODEL"], "input": text.strip(),
                       "max_output_tokens": 16000, "reasoning": {"effort": "high"}}).encode()
def fail(msg, code):
    print(f"Muse error: {msg.replace(key, '***')}"[:300], file=sys.stderr); sys.exit(code)
resp = None
for attempt in range(3):
    req = urllib.request.Request("https://api.meta.ai/v1/responses", data=req_body, method="POST",
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            resp = json.loads(r.read()); break
    except urllib.error.HTTPError as e:
        if e.code == 429 and attempt < 2:
            time.sleep(float(e.headers.get("Retry-After") or 10 * (attempt + 1))); continue
        fail(f"HTTP {e.code}", 4)
    except Exception as e:
        fail(f"{type(e).__name__}: {e}", 5)
if resp is None:
    fail("HTTP 429 after 2 retries", 4)
out = resp.get("output_text") if isinstance(resp.get("output_text"), str) else ""
if not out:
    out = "\n".join(c.get("text", "") for i in resp.get("output", []) if i.get("type") == "message"
                    for c in i.get("content", []) if c.get("type") == "output_text")
if not out.strip():
    fail("empty reply", 6)
print(out.strip())
PY
```

## `tools/usage-report.py`

```
#!/usr/bin/env python3
"""Claude usage report for one run. Read-only.

Reads the session logs Claude Code keeps in ~/.claude/projects/<dir>/
(main sessions *.jsonl, subagents in <session>/subagents/*.jsonl with a
.meta.json naming the agent type) and prints a markdown report:
tokens per session, per agent type and per model, session/subagent counts.

Usage:
  python3 tools/usage-report.py [PROJECT_DIR] [--since ISO_TIME]
  PROJECT_DIR defaults to the current directory.
  --since keeps only messages at or after that time (e.g. 2026-12-02T15:00:00Z).

It cannot read the 5-hour or weekly limit %. Record those by hand from /usage
(see docs/METRICS.md, "Claude usage").
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from collections import defaultdict
from pathlib import Path

KEYS = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"]


def parse_time(s: str) -> datetime:
    d = datetime.fromisoformat(s.strip().replace(" ", "T").replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)  # no zone = UTC


def project_log_dir(project: Path) -> Path:
    root = Path.home() / ".claude" / "projects"
    path = str(project.resolve())
    guess = root / "".join(c if c.isalnum() else "-" for c in path)
    if guess.is_dir():
        return guess
    # Long paths are shortened by Claude Code: find the folder whose logs have this cwd.
    for log in root.glob("*/*.jsonl"):
        with log.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                if '"cwd"' in line:
                    try:
                        if json.loads(line).get("cwd") == path:
                            return log.parent
                    except json.JSONDecodeError:
                        pass
                    break
    return guess


def read_usage(path: Path, since: datetime | None):
    """Yield (timestamp, model, usage) once per assistant message id."""
    seen = set()
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                d = json.loads(line)
            except json.JSONDecodeError:
                continue
            msg = d.get("message")
            if d.get("type") != "assistant" or not isinstance(msg, dict) or "usage" not in msg:
                continue
            ts = d.get("timestamp", "")
            if since and (not ts or parse_time(ts) < since):
                continue
            mid = msg.get("id") or d.get("uuid")
            if mid in seen:
                continue
            seen.add(mid)
            yield ts, msg.get("model", "?"), msg["usage"]


def add(acc, u):
    for k in KEYS:
        acc[k] += u.get(k) or 0
    acc["messages"] += 1


def total(acc):
    return sum(acc[k] for k in KEYS)


def fmt(n):
    return f"{n:,}"


def row(name, acc, runs=None):
    r = f" {fmt(runs)} |" if runs is not None else ""
    return (f"| {name} |{r} {fmt(acc['messages'])} | {fmt(acc['input_tokens'])} | "
            f"{fmt(acc['cache_creation_input_tokens'])} | {fmt(acc['cache_read_input_tokens'])} | "
            f"{fmt(acc['output_tokens'])} | {fmt(total(acc))} |")


HEAD = ("| {} | Msgs | Input | Cache write | Cache read | Output | Total |\n"
        "|---|---|---|---|---|---|---|")
HEAD_RUNS = ("| {} | Runs | Msgs | Input | Cache write | Cache read | Output | Total |\n"
             "|---|---|---|---|---|---|---|---|")


def main():
    args = sys.argv[1:]
    one_line = False
    if "--one-line" in args:
        one_line = True
        args.remove("--one-line")
    since = None
    if "--since" in args:
        i = args.index("--since")
        since = parse_time(args[i + 1])
        del args[i:i + 2]
    project = Path(args[0]) if args else Path.cwd()
    logdir = project_log_dir(project)
    if not logdir.is_dir():
        sys.exit(f"No logs at {logdir}")

    new = lambda: defaultdict(int)
    by_session, by_agent, by_model, grand = {}, defaultdict(new), defaultdict(new), new()
    first, last = None, None
    sessions = subagents = 0
    runs_by_agent = defaultdict(int)

    def take(path, agent, sess_acc):
        nonlocal first, last
        got = False
        for ts, model, u in read_usage(path, since):
            got = True
            for acc in (sess_acc, by_agent[agent], by_model[model], grand):
                add(acc, u)
            first = ts if first is None or ts < first else first
            last = ts if last is None or ts > last else last
        return got

    for main_log in sorted(logdir.glob("*.jsonl")):
        sid = main_log.stem
        acc = new()
        used = take(main_log, "main (orchestrator)", acc)
        subdir = logdir / sid / "subagents"
        for sub in sorted(subdir.glob("*.jsonl")) if subdir.is_dir() else []:
            meta = sub.with_name(sub.stem + ".meta.json")
            agent = "?"
            if meta.exists():
                try:
                    agent = json.loads(meta.read_text()).get("agentType", "?")
                except json.JSONDecodeError:
                    pass
            if take(sub, agent, acc):
                subagents += 1
                runs_by_agent[agent] += 1
                used = True
        if used:
            sessions += 1
            by_session[sid] = acc

    if one_line:
        print(
            f"USAGE total={total(grand)} out={grand['output_tokens']} "
            f"cache_read={grand['cache_read_input_tokens']} "
            f"sessions={sessions} subagents={subagents}"
        )
        return
    makers = by_agent.get("maker")
    print("## Claude usage (from session log files)\n")
    print(f"- Log folder: `{logdir}`")
    print(f"- Window: {first} → {last}" + (f" (since {since.isoformat()})" if since else ""))
    print(f"- Main sessions: {sessions} · Subagent runs: {subagents}")
    print(f"- Total tokens: {fmt(total(grand))} (output {fmt(grand['output_tokens'])})")
    if makers:
        n = runs_by_agent["maker"]
        print(f"- Maker runs: {n} · Average tokens per maker: {fmt(total(makers) // max(n, 1))}")
    print()
    for title, table in (("Agent", by_agent), ("Model", by_model), ("Session", by_session)):
        with_runs = title == "Agent"
        print((HEAD_RUNS if with_runs else HEAD).format(title))
        for name, acc in sorted(table.items(), key=lambda kv: -total(kv[1])):
            r = (sessions if name == "main (orchestrator)" else runs_by_agent[name]) if with_runs else None
            print(row(name, acc, r))
        print()
    print("Total = input + cache write + cache read + output. Cache read is billed at a "
          "much lower rate than input. Level: ran.")


if __name__ == "__main__":
    main()
```

## `tools/export-chat-logs.py`

```
#!/usr/bin/env python3
"""Export Claude Code chat logs into chat-logs/ (run by the scribe).

Copies the session files Claude Code keeps in ~/.claude/projects/<dir>/
(main sessions <session>.jsonl, subagents in <session>/subagents/*.jsonl)
since run_start into chat-logs/ (mirrored), writes one .md per session,
and redacts keys, every .env value, emails and the home path.
Fails with file:line on any leftover secret.
Also writes the dialogue files, generated from the same main-session
jsonl in the same run, with the same redaction:
chat-logs/all-dialogue.md (all main sessions merged, in time order) and
chat-logs/session-index.md (index of sessions, then one section per
session). Every turn is `Felix: <verbatim>` then `Claude: <one-line
summary>`. Only main sessions inside the run window; subagent chats
and sessions outside the window are excluded. Both files are for the
judges in the submitted repo, never for a public page.

Usage:
  python3 tools/export-chat-logs.py [PROJECT_DIR] [--since ISO_TIME] [--out chat-logs]
  python3 tools/export-chat-logs.py --selftest
  PROJECT_DIR defaults to the current directory.
  --since keeps only messages at or after that time (e.g. run_start_utc).
  --claude-home overrides ~/.claude (selftest only).
"""
from __future__ import annotations

import json
import re
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
BEARER_RE = re.compile(r"Bearer\s+[A-Za-z0-9._\-~+/=]{8,}")
SK_RE = re.compile(r"sk-[A-Za-z0-9\-_]{8,}")


def parse_time(s: str) -> datetime:
    d = datetime.fromisoformat(s.strip().replace(" ", "T").replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def project_log_dir(project: Path, claude_home: Path | None = None) -> Path:
    root = (claude_home or Path.home() / ".claude") / "projects"
    path = str(project.resolve())
    guess = root / "".join(c if c.isalnum() else "-" for c in path)
    if guess.is_dir():
        return guess
    for log in root.glob("*/*.jsonl"):
        with log.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                if '"cwd"' in line:
                    try:
                        if json.loads(line).get("cwd") == path:
                            return log.parent
                    except json.JSONDecodeError:
                        pass
                    break
    return guess


def env_values(project: Path) -> list[str]:
    vals: list[str] = []
    env = project / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if line.startswith("export "):
                line = line[7:]
            if "=" in line and not line.startswith("#"):
                v = line.split("=", 1)[1].strip().strip('"').strip("'")
                if len(v) >= 4:
                    vals.append(v)
    return sorted(set(vals), key=len, reverse=True)


def redact(text: str, secrets: list[str], home: str) -> str:
    for s in secrets:
        if s:
            text = text.replace(s, "***")
    if home:
        text = text.replace(home, "***HOME***")
    text = BEARER_RE.sub("Bearer ***", text)
    text = SK_RE.sub("***", text)
    text = EMAIL_RE.sub("***@***", text)
    return text


def leftovers(path: Path, secrets: list[str], home: str) -> list[str]:
    hits: list[str] = []
    for n, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
        reasons = []
        for s in secrets:
            if s and s in line:
                reasons.append("env value")
        if home and home in line:
            reasons.append("home path")
        if BEARER_RE.search(line):
            reasons.append("Bearer token")
        if SK_RE.search(line):
            reasons.append("sk- key")
        if EMAIL_RE.search(line):
            reasons.append("email")
        if reasons:
            hits.append(f"{path}:{n}: leftover {', '.join(sorted(set(reasons)))}")
    return hits


SUMMARY_MAX = 200


def _blocks(content):
    if isinstance(content, str):
        return [{"type": "text", "text": content}]
    if isinstance(content, list):
        return [b for b in content if isinstance(b, dict)]
    return []


def _is_meta(entry: dict) -> bool:
    return bool(entry.get("isMeta")) or bool(entry.get("message", {}).get("isMeta"))


def summarize_assistant(text_parts: list[str], tool_count: int, last_tool_result: str) -> str:
    """One-line Claude summary for a turn. Rule (fixed, do not paraphrase):
    take the last non-empty line of the assistant's final text, truncated
    to SUMMARY_MAX chars. A turn with no assistant text is tool-only:
    "Ran N tool(s), result <first line of the last tool result, max 80
    chars>". A turn with neither text nor tools: "No reply."
    """
    text = "\n".join(p for p in text_parts if p.strip())
    if text.strip():
        last = [ln.strip() for ln in text.splitlines() if ln.strip()][-1]
        return last if len(last) <= SUMMARY_MAX else last[:SUMMARY_MAX - 1] + "…"
    if tool_count:
        y = [ln.strip() for ln in last_tool_result.splitlines() if ln.strip()]
        head = y[-1] if y else ""
        if len(head) > 80:
            head = head[:79] + "…"
        noun = "tool" if tool_count == 1 else "tools"
        return f"Ran {tool_count} {noun}, result {head}" if head else f"Ran {tool_count} {noun}."
    return "No reply."


def parse_dialogue_turns(records: list[dict], since: datetime | None) -> list[dict]:
    """Group one main session's jsonl records into turns.

    A turn starts at a user message that carries at least one text block
    (that is Felix chatting). User messages that only carry tool results
    belong to the open turn: their text is the tool result of that turn.
    Assistant messages add text, count tool uses, and keep the last tool
    result text for the tool-only summary rule. Messages before `since`
    are dropped; meta messages are dropped.
    """
    turns: list[dict] = []
    cur: dict | None = None
    last_ts = ""
    for rec in records:
        if _is_meta(rec):
            continue
        ts = rec.get("timestamp", "")
        if since and ts:
            try:
                if parse_time(ts) < since:
                    continue
            except ValueError:
                pass
        if ts:
            last_ts = ts
        kind = rec.get("type", "")
        msg = rec.get("message") or {}
        blocks = _blocks(msg.get("content"))
        if kind == "user":
            texts = [b.get("text", "") for b in blocks if b.get("type") == "text"]
            results = [b.get("text", "") or b.get("content", "") for b in blocks if b.get("type") == "tool_result"]
            if texts and any(t.strip() for t in texts):
                cur = {"ts": ts, "user": "\n".join(t for t in texts if t.strip()),
                       "text_parts": [], "tools": 0, "last_tool_result": ""}
                turns.append(cur)
            elif results and cur is not None:
                joined = "\n".join(str(r) for r in results if str(r).strip())
                if joined:
                    cur["last_tool_result"] = joined
        elif kind == "assistant" and cur is not None:
            for b in blocks:
                if b.get("type") == "text" and b.get("text", "").strip():
                    cur["text_parts"].append(b["text"])
                elif b.get("type") == "tool_use":
                    cur["tools"] += 1
    out_turns = []
    for t in turns:
        out_turns.append({"ts": t["ts"], "user": t["user"],
                          "summary": summarize_assistant(t["text_parts"], t["tools"], t["last_tool_result"])})
    return out_turns, last_ts


def collect_dialogue(src_dir: Path, since: datetime | None, secrets: list[str], home: str) -> list[dict]:
    """All main sessions (top-level jsonl files only, never subagents),
    grouped by session, ordered by first turn. Sessions with no turn
    inside the run window are skipped. Felix text and the Claude summary
    are redacted with the same secrets as the raw export.
    """
    sessions: list[dict] = []
    for src in sorted(src_dir.glob("*.jsonl")):
        records: list[dict] = []
        with src.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    records.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
        turns, end_ts = parse_dialogue_turns(records, since)
        if not turns:
            continue
        for t in turns:
            t["user"] = redact(t["user"], secrets, home)
            t["summary"] = redact(t["summary"], secrets, home)
        sessions.append({"id": src.stem, "start": turns[0]["ts"],
                         "end": end_ts or turns[-1]["ts"], "turns": turns})
    sessions.sort(key=lambda s: (s["start"] or "", s["id"]))
    return sessions


def write_dialogue(out: Path, sessions: list[dict]) -> None:
    """Write chat-logs/all-dialogue.md (merged, time order, session
    separators) and chat-logs/session-index.md (index table, then one
    section per session, same turns, same order). Both files carry the
    same turns: never edit one without regenerating the other.
    """
    def turn_lines(t: dict) -> list[str]:
        return [f"### {t['ts']}" if t["ts"] else "### (no timestamp)", "",
                f"Felix: {t['user']}", "", f"Claude: {t['summary']}", ""]

    header = ["# Chat dialogue — all main sessions", "",
              "Every turn of Felix chatting with Claude Code in the terminal,",
              "all main sessions merged in time order. Felix lines are verbatim;",
              "Claude lines are a one-line summary of that turn's result.",
              "Generated by `tools/export-chat-logs.py` from the session jsonl",
              "files, with keys, .env values, emails and home paths redacted.",
              "For the judges in the submitted repo; never publish this file.", ""]
    lines = list(header)
    for n, s in enumerate(sessions, 1):
        if n > 1:
            lines.append("---")
            lines.append("")
        lines += [f"## Session {n} — {s['id']} — {s['start']} → {s['end']}", ""]
        for t in s["turns"]:
            lines += turn_lines(t)
    (out / "all-dialogue.md").write_text("\n".join(lines), encoding="utf-8")

    idx = ["# Chat dialogue — session index", "",
           "Index of the main Claude Code sessions in the run, then one",
           "section per session with the same turns as all-dialogue.md.",
           "Felix lines are verbatim; Claude lines are a one-line summary.",
           "Generated by `tools/export-chat-logs.py`; redacted like the raw export.",
           "For the judges in the submitted repo; never publish this file.", "",
           "| Session | Session id | Start | End | Turns |",
           "| --- | --- | --- | --- | ---: |"]
    for n, s in enumerate(sessions, 1):
        idx.append(f"| {n} | `{s['id']}` | {s['start']} | {s['end']} | {len(s['turns'])} |")
    idx.append("")
    for n, s in enumerate(sessions, 1):
        idx += [f"## Session {n} — {s['id']} — {s['start']} → {s['end']}", ""]
        for t in s["turns"]:
            idx += turn_lines(t)
    (out / "session-index.md").write_text("\n".join(idx), encoding="utf-8")


def export(project: Path, since: datetime | None, out: Path, claude_home: Path | None = None) -> int:
    src_dir = project_log_dir(project, claude_home)
    if not src_dir.is_dir():
        print(f"FAIL no chat logs found for {project} (looked in {src_dir})", file=sys.stderr)
        return 1
    secrets = env_values(project)
    home = str(Path.home())
    out.mkdir(parents=True, exist_ok=True)
    sessions: dict[str, list[Path]] = {}
    for src in sorted(src_dir.rglob("*.jsonl")):
        rel = src.relative_to(src_dir)
        dest = out / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        kept = 0
        with src.open(encoding="utf-8", errors="replace") as f, dest.open("w", encoding="utf-8") as g:
            for line in f:
                if since:
                    try:
                        ts = json.loads(line).get("timestamp", "")
                        if ts and parse_time(ts) < since:
                            continue
                    except (json.JSONDecodeError, ValueError):
                        pass
                g.write(redact(line, secrets, home))
                kept += 1
        if kept:
            session = rel.parts[0] if len(rel.parts) > 1 else rel.stem
            sessions.setdefault(session, []).append(dest)
        else:
            dest.unlink(missing_ok=True)
    # one .md per main session
    for session, files in sorted(sessions.items()):
        md = out / f"{session}.md"
        lines = [f"# Chat log — {session}", ""]
        for f in files:
            lines.append(f"- `{f.relative_to(out)}`")
        lines += ["", "Exported by `tools/export-chat-logs.py`; keys, .env values, emails and home paths redacted."]
        md.write_text("\n".join(lines) + "\n", encoding="utf-8")
    # dialogue files: main sessions only, merged + per-session index,
    # same source, same run, same redaction as the raw export above.
    write_dialogue(out, collect_dialogue(src_dir, since, secrets, home))
    bad: list[str] = []
    for f in sorted(out.rglob("*")):
        if f.is_file() and f.suffix in (".jsonl", ".md"):
            bad += leftovers(f, secrets, home)
    if bad:
        for b in bad:
            print(f"FAIL {b}", file=sys.stderr)
        return 1
    print(f"exported {sum(len(v) for v in sessions.values())} files, {len(sessions)} sessions into {out}")
    return 0


def selftest() -> int:
    with tempfile.TemporaryDirectory() as td:
        base = Path(td)
        proj = base / "proj"
        proj.mkdir()
        (proj / ".env").write_text("MUSE_AI_API=secret-muse-key-1234\nGEMINI_AI_API=secret-gemini-key-5678\n", encoding="utf-8")
        claude_home = base / ".claude"
        logdir = claude_home / "projects" / "proj"
        logdir.mkdir(parents=True)
        session = {
            "type": "assistant", "timestamp": "2026-12-05T10:00:00Z", "cwd": str(proj.resolve()),
            "message": {"id": "m1", "model": "sonnet", "content": "key secret-muse-key-1234, mail felix@example.com, home " + str(Path.home()) + ", Bearer abcdefgh12345678, sk-ant-abcdefgh12345678"},
        }
        (logdir / "sess1.jsonl").write_text(json.dumps(session) + "\n", encoding="utf-8")
        sub = logdir / "sess1" / "subagents"
        sub.mkdir(parents=True)
        (sub / "agent1.jsonl").write_text(json.dumps({**session, "message": {"id": "m2", "model": "haiku", "content": "subagent note"}}) + "\n", encoding="utf-8")
        out = base / "chat-logs"
        rc = export(proj, parse_time("2026-12-05T09:00:00Z"), out, claude_home)
        if rc != 0:
            print("FAIL selftest: export returned non-zero", file=sys.stderr)
            return 1
        got = (out / "sess1.jsonl").read_text(encoding="utf-8")
        for bad in ("secret-muse-key-1234", "secret-gemini-key-5678", "felix@example.com", str(Path.home()), "abcdefgh12345678", "sk-ant-"):
            if bad in got:
                print(f"FAIL selftest: {bad!r} leaked into output", file=sys.stderr)
                return 1
        if not (out / "sess1.md").exists() or not (out / "sess1" / "subagents" / "agent1.jsonl").exists():
            print("FAIL selftest: session .md or subagent file missing", file=sys.stderr)
            return 1
        # dialogue files: two main sessions, one session switch, one
        # tool-only turn, one pre-window message, one subagent chat.
        def _rec(kind, ts, content):
            return {"type": kind, "timestamp": ts, "cwd": str(proj.resolve()),
                    "message": {"role": "user" if kind == "user" else "assistant",
                                "content": content}}
        sess_a = [
            _rec("user", "2026-12-05T08:00:00Z", [{"type": "text", "text": "OLD MESSAGE BEFORE RUN"}]),
            _rec("user", "2026-12-05T10:00:00Z", [{"type": "text", "text": "Build the login endpoint, mail me at felix@example.com"}]),
            _rec("assistant", "2026-12-05T10:01:00Z", [{"type": "text", "text": "Done.\nLogin endpoint is live at /login and returns 200."}]),
            _rec("user", "2026-12-05T10:02:00Z", [{"type": "text", "text": "Now run the tests"}]),
            _rec("assistant", "2026-12-05T10:03:00Z", [{"type": "tool_use", "id": "t1", "name": "Bash", "input": {}}]),
            _rec("user", "2026-12-05T10:04:00Z", [{"type": "tool_result", "tool_use_id": "t1", "content": "12 passed, 0 failed"}]),
        ]
        (logdir / "sess-a.jsonl").write_text("\n".join(json.dumps(r) for r in sess_a) + "\n", encoding="utf-8")
        sess_b = [
            _rec("user", "2026-12-05T11:00:00Z", [{"type": "text", "text": "Second session hello"}]),
            _rec("assistant", "2026-12-05T11:01:00Z", [{"type": "text", "text": "Hello back, all green."}]),
        ]
        (logdir / "sess-b.jsonl").write_text("\n".join(json.dumps(r) for r in sess_b) + "\n", encoding="utf-8")
        sub2 = logdir / "sess-a" / "subagents"
        sub2.mkdir(parents=True, exist_ok=True)
        (sub2 / "agent2.jsonl").write_text(json.dumps(
            _rec("user", "2026-12-05T10:05:00Z", [{"type": "text", "text": "SUBAGENT SECRET TEXT"}])) + "\n", encoding="utf-8")
        rc2 = export(proj, parse_time("2026-12-05T09:00:00Z"), out, claude_home)
        if rc2 != 0:
            print("FAIL selftest: dialogue export returned non-zero", file=sys.stderr)
            return 1
        merged = (out / "all-dialogue.md").read_text(encoding="utf-8")
        indexed = (out / "session-index.md").read_text(encoding="utf-8")
        checks = [
            ("merged has Session 1 before Session 2", merged.index("## Session 1") < merged.index("## Session 2")),
            ("merged keeps Felix verbatim", "Felix: Build the login endpoint, mail me at ***@***" in merged),
            ("merged redacts the email", "felix@example.com" not in merged),
            ("merged Claude summary is the last line, one line", "Claude: Login endpoint is live at /login and returns 200." in merged),
            ("tool-only turn summarized", "Claude: Ran 1 tool, result 12 passed, 0 failed" in merged),
            ("pre-window message excluded", "OLD MESSAGE BEFORE RUN" not in merged),
            ("subagent chat excluded", "SUBAGENT SECRET TEXT" not in merged),
            ("merged has exactly 3 Felix turns", merged.count("Felix: ") == 3),
            ("index has the table + both sessions", "| Session | Session id |" in indexed and "## Session 1" in indexed and "## Session 2" in indexed),
            ("index agrees on the verbatim line", "Felix: Build the login endpoint, mail me at ***@***" in indexed),
            ("index has no subagent text", "SUBAGENT SECRET TEXT" not in indexed),
        ]
        for name, okk in checks:
            if not okk:
                print(f"FAIL selftest: dialogue {name}", file=sys.stderr)
                return 1
        for line in merged.splitlines():
            if line.startswith("Claude: ") and len(line) - len("Claude: ") > 200:
                print("FAIL selftest: dialogue Claude summary over 200 chars", file=sys.stderr)
                return 1
        # leftover detector must catch an unredacted secret
        probe = base / "probe.txt"
        probe.write_text("leaked Bearer abcdefgh12345678 here\n", encoding="utf-8")
        if not leftovers(probe, [], ""):
            print("FAIL selftest: leftover detector missed a Bearer token", file=sys.stderr)
            return 1
        print("PASS export-chat-logs.py --selftest (export + redact + leftover detector + dialogue)")
        return 0


def main() -> int:
    args = sys.argv[1:]
    if "--selftest" in args:
        return selftest()
    project = Path(args[0]) if args and not args[0].startswith("--") else Path(".")
    since = None
    out = Path("chat-logs")
    claude_home = None
    i = 0
    while i < len(args):
        if args[i] == "--since" and i + 1 < len(args):
            since = parse_time(args[i + 1]); i += 2
        elif args[i] == "--out" and i + 1 < len(args):
            out = Path(args[i + 1]); i += 2
        elif args[i] == "--claude-home" and i + 1 < len(args):
            claude_home = Path(args[i + 1]); i += 2
        else:
            i += 1
    return export(project, since, out, claude_home)


if __name__ == "__main__":
    sys.exit(main())
```

## `tools/check-layout.py`

```
#!/usr/bin/env python3
"""Check the finished run's repo tree against harness-files/TARGET-TREE.md.

Reads the fenced `layout` block in TARGET-TREE.md (the single source of truth):
markers R/O/G/A/F/ROOT/C, phases step8/g3/submit, conditional `spec-public`.
Globs are anchored at the repo root and `**` crosses folders (no
PurePosixPath.match). Later-phase entries are allowed in earlier phases.

Usage:
  python3 tools/check-layout.py --phase step8            # after docs round 2
  python3 tools/check-layout.py --phase g3 --clean-clone # pre-G3 checklist
  python3 tools/check-layout.py --phase submit           # after make-ending + export, before the final push and tag
  python3 tools/check-layout.py --phase step8 --spec-public no
  python3 tools/check-layout.py --selftest
  --root <dir> and --tree <file> override the defaults (selftest only).
"""
from __future__ import annotations

import re
import subprocess
import sys
import tempfile
from pathlib import Path

PHASES = {"step8": 0, "g3": 1, "submit": 2}


def glob_to_regex(glob: str) -> re.Pattern:
    out = ""
    i = 0
    while i < len(glob):
        c = glob[i]
        if c == "*":
            if glob[i:i + 2] == "**":
                out += ".*"
                i += 2
                if i < len(glob) and glob[i] == "/":
                    i += 1
                continue
            out += "[^/]*"
        elif c == "?":
            out += "[^/]"
        elif c == "[":
            j = glob.find("]", i)
            out += glob[i:j + 1] if j > i else re.escape(c)
            i = j if j > i else i
        else:
            out += re.escape(c)
        i += 1
    return re.compile("^" + out + "$")


class Entry:
    def __init__(self, kind: str, pattern: str, phase: int = 0, key: str = ""):
        self.kind, self.pattern, self.phase, self.key = kind, pattern, phase, key
        self.regex = glob_to_regex(pattern)

    def matches(self, path: str) -> bool:
        return bool(self.regex.match(path))


def parse_tree(text: str) -> list[Entry]:
    m = re.search(r"^```layout\s*\n(.*?)^```\s*$", text, re.S | re.M)
    if not m:
        raise ValueError("TARGET-TREE.md: no fenced layout block")
    entries: list[Entry] = []
    for raw in m.group(1).splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        parts = line.split()
        kind = parts[0]
        phase = 0
        if parts and parts[-1] in ("@g3", "@submit"):
            phase = PHASES["g3"] if parts[-1] == "@g3" else PHASES["submit"]
            parts = parts[:-1]
        if kind == "ROOT":
            entries.append(Entry("ROOT", parts[1], phase))
        elif kind == "C":
            entries.append(Entry("C", parts[2], phase, parts[1]))
        elif kind in ("R", "O", "G", "A", "F"):
            entries.append(Entry(kind, parts[1], phase))
        else:
            raise ValueError(f"TARGET-TREE.md: unknown marker {kind!r} in {raw!r}")
    return entries


def tracked_files(root: Path) -> list[str]:
    r = subprocess.run(["git", "-C", str(root), "ls-files"], capture_output=True, text=True, timeout=30)
    if r.returncode != 0:
        raise RuntimeError(f"git ls-files failed in {root}: {r.stderr.strip()[:200]}")
    return sorted(l for l in r.stdout.splitlines() if l.strip())


def check(root: Path, tree_path: Path, phase: str, spec_public: str, clean_clone: bool) -> list[str]:
    failures: list[str] = []
    entries = parse_tree(tree_path.read_text(encoding="utf-8"))
    phase_n = PHASES[phase]
    files = tracked_files(root)
    file_set = set(files)
    active = [e for e in entries if e.phase <= phase_n]
    later = [e for e in entries if e.phase > phase_n]

    def allowed(path: str) -> bool:
        return any(e.matches(path) for e in active + later if e.kind in ("R", "O", "G", "A")) or \
            any(e.kind == "C" and e.key == "spec-public" and spec_public == "yes" and e.matches(path) for e in active + later)

    # ROOT allow-list: every top-level tracked entry must be named
    roots = {e.pattern for e in entries if e.kind == "ROOT"}
    for f in files:
        top = f.split("/")[0]
        if top not in roots:
            failures.append(f"unexpected top-level entry: {top} (from {f})")
    # required / group / conditional / forbidden
    for e in active:
        if e.kind == "R" and e.pattern not in file_set:
            failures.append(f"missing required file: {e.pattern}")
        elif e.kind == "G" and not any(e.matches(f) for f in files):
            failures.append(f"missing required group: {e.pattern}")
        elif e.kind == "C" and e.key == "spec-public":
            if spec_public == "yes" and e.pattern not in file_set:
                failures.append(f"missing required file (spec-public=yes): {e.pattern}")
            if spec_public == "no" and e.pattern in file_set:
                failures.append(f"forbidden file (spec-public=no): {e.pattern}")
        elif e.kind == "F" and any(e.matches(f) for f in files):
            bad = sorted(f for f in files if e.matches(f))
            failures.append(f"forbidden files match {e.pattern}: {', '.join(bad[:5])}")
    # unexpected tracked files
    for f in files:
        if not allowed(f):
            failures.append(f"unexpected file: {f}")
    # clean-clone comparison
    if clean_clone:
        with tempfile.TemporaryDirectory() as td:
            clone = Path(td) / "cc"
            r = subprocess.run(["git", "clone", "-q", str(root), str(clone)], capture_output=True, text=True, timeout=120)
            if r.returncode != 0:
                failures.append(f"clean clone failed: {r.stderr.strip()[:200]}")
            else:
                cloned = tracked_files(clone)
                if cloned != files:
                    only_here = sorted(set(files) - set(cloned))
                    only_clone = sorted(set(cloned) - set(files))
                    failures.append(f"clean-clone ls-files differs: only here {only_here[:5]}, only clone {only_clone[:5]}")
    return failures


def _run_selftest_case(name: str, tree: str, files: dict[str, str], phase: str, spec_public: str, expect_pass: bool) -> bool:
    with tempfile.TemporaryDirectory() as td:
        root = Path(td) / "repo"
        (root / "harness-files").mkdir(parents=True)
        (root / "harness-files" / "TARGET-TREE.md").write_text(tree, encoding="utf-8")
        for rel, body in files.items():
            p = root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(body, encoding="utf-8")
        subprocess.run(["git", "-C", str(root), "init", "-q"], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.email", "t@t"], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.name", "t"], check=True)
        subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
        subprocess.run(["git", "-C", str(root), "commit", "-qm", "t"], check=True)
        failures = check(root, root / "harness-files" / "TARGET-TREE.md", phase, spec_public, False)
        passed = not failures
        ok = passed == expect_pass
        print(f"  {'PASS' if ok else 'FAIL'} selftest {name}: expected {'pass' if expect_pass else 'fail'}, got {'pass' if passed else 'fail: ' + '; '.join(failures[:2])}")
        return ok


def selftest() -> int:
    base_tree = """```layout
ROOT README.md
ROOT docs
ROOT work
ROOT harness-files
ROOT chat-logs
R README.md
R harness-files/TARGET-TREE.md
A work/logs/**
F logs/**
C spec-public work/spec.md
R docs/CONTRACT.md
R docs/openapi.json @g3
G docs/adr/[0-9][0-9][0-9][0-9]-*.md @g3
R chat-logs/all-dialogue.md @submit
R chat-logs/session-index.md @submit
```"""
    ok = True
    # spec-public both values
    ok &= _run_selftest_case("spec-public=yes, spec present", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": ""}, "step8", "yes", True)
    ok &= _run_selftest_case("spec-public=no, spec present", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": ""}, "step8", "no", False)
    ok &= _run_selftest_case("spec-public=no, spec absent", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": ""}, "step8", "no", True)
    # F logs/** must not match work/logs/x
    ok &= _run_selftest_case("F logs/** vs work/logs/x", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "work/logs/x.md": ""}, "step8", "yes", True)
    ok &= _run_selftest_case("F logs/** vs logs/x", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "logs/x.md": ""}, "step8", "yes", False)
    # later-phase file allowed early
    ok &= _run_selftest_case("later-phase openapi at step8", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}"}, "step8", "yes", True)
    # ADR 0010 at g3
    ok &= _run_selftest_case("ADR 0010 at g3", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": ""}, "g3", "yes", True)
    # missing required / unexpected file
    ok &= _run_selftest_case("missing CONTRACT", base_tree,
                             {"README.md": "", "work/spec.md": ""}, "step8", "yes", False)
    ok &= _run_selftest_case("unexpected file", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "stray.txt": ""}, "step8", "yes", False)
    # dialogue files required at submit, missing fails
    ok &= _run_selftest_case("dialogue present at submit", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": "", "chat-logs/all-dialogue.md": "", "chat-logs/session-index.md": ""}, "submit", "yes", True)
    ok &= _run_selftest_case("dialogue missing at submit", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": ""}, "submit", "yes", False)
    # B13: reports/ is allowed (A) at submit, never required
    reports_tree = base_tree.replace(
        "ROOT chat-logs\n",
        "ROOT chat-logs\nROOT reports\nA reports/**\n")
    ok &= _run_selftest_case("reports present at submit", reports_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": "", "chat-logs/all-dialogue.md": "", "chat-logs/session-index.md": "", "reports/README.md": "", "reports/FINAL-REPORT.md": ""}, "submit", "yes", True)
    ok &= _run_selftest_case("reports absent at submit", reports_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": "", "chat-logs/all-dialogue.md": "", "chat-logs/session-index.md": ""}, "submit", "yes", True)
    # B14: docs/FINAL-REPORT.md required at g3
    g3_tree = base_tree.replace(
        "R docs/openapi.json @g3\n",
        "R docs/openapi.json @g3\nR docs/FINAL-REPORT.md @g3\n")
    ok &= _run_selftest_case("FINAL-REPORT present at g3", g3_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": "", "docs/FINAL-REPORT.md": ""}, "g3", "yes", True)
    ok &= _run_selftest_case("FINAL-REPORT absent at g3", g3_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": ""}, "g3", "yes", False)
    print("PASS check-layout.py --selftest" if ok else "FAIL check-layout.py --selftest")
    return 0 if ok else 1


def main() -> int:
    args = sys.argv[1:]
    if "--selftest" in args:
        return selftest()
    phase = "step8"
    spec_public = "yes"
    clean_clone = False
    root = Path(__file__).resolve().parent.parent
    tree = root / "harness-files" / "TARGET-TREE.md"
    i = 0
    while i < len(args):
        if args[i] == "--phase" and i + 1 < len(args):
            phase = args[i + 1]; i += 2
        elif args[i] == "--spec-public" and i + 1 < len(args):
            spec_public = args[i + 1]; i += 2
        elif args[i] == "--clean-clone":
            clean_clone = True; i += 1
        elif args[i] == "--root" and i + 1 < len(args):
            root = Path(args[i + 1]); i += 2
        elif args[i] == "--tree" and i + 1 < len(args):
            tree = Path(args[i + 1]); i += 2
        else:
            i += 1
    if phase not in PHASES:
        print(f"FAIL unknown phase {phase!r}", file=sys.stderr)
        return 2
    if spec_public not in ("yes", "no"):
        print(f"FAIL --spec-public must be yes|no, got {spec_public!r}", file=sys.stderr)
        return 2
    try:
        failures = check(root, tree, phase, spec_public, clean_clone)
    except (ValueError, RuntimeError) as e:
        print(f"FAIL {e}", file=sys.stderr)
        return 2
    if failures:
        print(f"FAIL check-layout.py --phase {phase} ({len(failures)} problem(s)):")
        for f in failures:
            print(f"  - {f}")
        return 1
    print(f"PASS check-layout.py --phase {phase} (spec-public={spec_public})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

## `tools/gen-openapi.ts`

```
// tools/gen-openapi.ts — regenerate docs/openapi.json from the running app's
// swagger plugin, plus a deterministic CONTRACT overlay for auth, error shape
// and error codes (from docs/CONTRACT.md §5).
//
// Usage: DATABASE_URL=<redacted> node tools/gen-openapi.ts
//
// The overlay is the CONTRACT's values, not the swagger defaults:
//  - protected routes get Bearer security + 401 UNAUTHENTICATED,
//  - error bodies are flat {"error": "<CODE>", "message": "<text>"},
//  - each operation lists its own error codes,
//  - a 503 SERVICE_UNAVAILABLE is added on every operation.
import { buildApp } from '../api/src/app.js';
import { pool } from '../api/src/db.js';
import { runMigrations } from '../api/src/db/migrate.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// TODO(J7): fill from docs/CONTRACT.md §5 — one row per operation:
// [status, code, description]. Never invent a code the CONTRACT does not state.
// The table must be non-empty when this tool runs; an empty table fails loudly
// (see the guard at the top of main()).
const ERRORS: Record<string, Array<[number, string, string]>> = {};

// TODO(J7): fill from docs/CONTRACT.md — the operations that require a Bearer
// token. Every operation listed here gets Bearer security + 401 UNAUTHENTICATED.
const PROTECTED = new Set<string>([]);

// TODO(J7): fill from docs/CONTRACT.md — the operations whose success status is
// 201 (created) instead of the swagger default 200.
const CREATED = new Set<string>([]);

const ERROR_BODY = {
  type: 'object',
  properties: { error: { type: 'string' }, message: { type: 'string' } },
  required: ['error', 'message'],
};

async function main() {
  // Fail loudly if the ERRORS table was never filled from CONTRACT §5:
  // an empty table would silently ship a spec with no error codes.
  if (Object.keys(ERRORS).length === 0) {
    console.error(
      'gen-openapi: ERRORS table is empty — fill it from docs/CONTRACT.md §5 ' +
        '(one row per operation: [status, code, description]) before running. TODO(J7).',
    );
    process.exit(1);
  }
  await runMigrations();
  const app = buildApp();
  await app.ready();
  const spec = app.swagger() as Record<string, any>;
  const paths = spec.paths as Record<string, Record<string, any>>;
  for (const [route, methods] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(methods)) {
      const key = `${method.toLowerCase()} ${route}`;
      if (PROTECTED.has(key)) {
        op.security = [{ bearerAuth: [] }];
        op.responses['401'] = {
          description: 'Missing or invalid token',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
        };
      }
      if (CREATED.has(key) && op.responses['200']) {
        op.responses['201'] = op.responses['200'];
        op.responses['201'].description = 'Created';
        delete op.responses['200'];
      }
      const errs = ERRORS[key];
      if (errs) {
        for (const [status, code, desc] of errs) {
          op.responses[String(status)] = {
            description: desc,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorBody' },
                example: { error: code, message: desc },
              },
            },
          };
        }
      }
      op.responses['503'] = {
        description: 'Service unavailable',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorBody' },
            example: { error: 'SERVICE_UNAVAILABLE', message: 'Service unavailable' },
          },
        },
      };
    }
  }
  spec.components = spec.components ?? {};
  spec.components.securitySchemes = {
    bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
  };
  spec.components.schemas = spec.components.schemas ?? {};
  spec.components.schemas.ErrorBody = ERROR_BODY;
  const out = path.resolve(__dirname, '..', 'docs', 'openapi.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(spec, null, 2) + '\n');
  console.log(`wrote ${out}`);
  await app.close();
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

## `tools/make-beginning.py`

```python
#!/usr/bin/env python3
"""Generate static beginning.html from harness files. Std-lib only, zero network."""
from __future__ import annotations

import html
import re
import sys
from pathlib import Path


def link_src(path: str, line: int = 1, label: str | None = None) -> str:
    txt = html.escape(label or f"{path}:{line}")
    href = html.escape(f"{path}#L{line}")
    return f'<a href="{href}">{txt}</a>'


def parse_agents(root: Path) -> list[dict[str, str]]:
    agents = []
    for p in sorted((root / ".claude" / "agents").glob("*.md")):
        lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
        meta: dict[str, str] = {"file": p.relative_to(root).as_posix(), "line": "1"}
        if lines and lines[0].strip() == "---":
            for i, ln in enumerate(lines[1:], start=2):
                if ln.strip() == "---":
                    break
                if ":" in ln:
                    k, v = ln.split(":", 1)
                    meta[k.strip()] = v.strip()
                    if k.strip() == "model":
                        meta["line"] = str(i)
        agents.append(meta)
    return agents


def parse_steps(root: Path) -> list[tuple[int, list[str]]]:
    skill = root / ".claude" / "skills" / "flow" / "SKILL.md"
    if not skill.exists():
        return []
    rows = []
    in_steps = False
    for i, ln in enumerate(skill.read_text(encoding="utf-8", errors="replace").splitlines(), start=1):
        if ln.startswith("## 1. Steps"):
            in_steps = True
            continue
        if in_steps and ln.startswith("## "):
            break
        if in_steps and ln.startswith("|") and not ln.startswith("| Step") and not ln.startswith("|---"):
            cells = [c.strip() for c in ln.strip().strip("|").split("|")]
            if cells:
                rows.append((i, cells))
    return rows


def parse_stop_point(root: Path) -> tuple[str, int]:
    return "Event day (run to G3)", 0


def build_html(root: Path) -> tuple[str, int, int, str]:
    agents = parse_agents(root)
    steps = parse_steps(root)
    stop_txt, stop_line = parse_stop_point(root)
    stop_ref = html.escape(stop_txt)

    agent_cards = "\n".join(
        '<div class="card">'
        f"<strong>{link_src(a['file'], int(a['line']), a.get('name', a['file']))}</strong>"
        f"<div>Model: {html.escape(a.get('model', 'default'))} · Effort: {html.escape(a.get('effort', 'default'))}</div>"
        f'<div class="muted">Tools: {html.escape(a.get("tools", "-"))}</div>'
        "</div>"
        for a in agents
    )

    def step_card(ln: int, cells: list[str]) -> str:
        labels = ["Target", "Make", "Break / approve", "Output"]
        lines = "".join(
            f'<div><span class="label">{lab}:</span> {html.escape(val)}</div>'
            for lab, val in zip(labels, cells[1:])
        )
        return (
            '<div class="card">'
            f"<strong>{link_src('.claude/skills/flow/SKILL.md', ln, cells[0])}</strong>"
            f"{lines}</div>"
        )

    step_cards = "\n".join(step_card(ln, cells) for ln, cells in steps)

    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hackathon Run — Beginning</title>
<style>
body{{font-family:system-ui,sans-serif;background:#0b0f14;color:#e6edf3;max-width:920px;margin:2rem auto;padding:0 1rem;line-height:1.6;font-size:16px}}
a{{color:#58a6ff}}
.card{{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:1rem 1.25rem;margin:1rem 0}}
.muted{{color:#9da7b1;font-size:14px}}
.label{{color:#9da7b1;font-size:13px;text-transform:uppercase;letter-spacing:.04em}}
table{{border-collapse:collapse;width:100%;margin:1rem 0}}
th,td{{border:1px solid #30363d;padding:6px 8px;text-align:left;font-size:14px}}
th{{background:#0d1117}}
pre,code{{background:#0d1117;color:#e6edf3}}
pre{{padding:10px;overflow:auto;border:1px solid #30363d;border-radius:6px}}
</style>
</head>
<body>
<div class="card">
<h1>Run Plan (Beginning)</h1>
<p><strong>Mode / Stop point:</strong> {stop_ref}</p>
<p class="muted">Sources: {link_src('.claude/skills/flow/SKILL.md', 1, 'SKILL.md steps')} · <a href="harness.html">harness.html</a> (full harness overview)</p>
</div>
<h2>Team ({len(agents)} agents)</h2>
{agent_cards}
<h2>Steps ({link_src('.claude/skills/flow/SKILL.md', 1, str(len(steps)) + ' steps')})</h2>
{step_cards}
</body>
</html>
"""
    return doc, len(agents), len(steps), stop_txt


def main() -> int:
    args = sys.argv[1:]
    check = "--check" in args
    root = Path(next((a for a in args if not a.startswith("-")), ".")).resolve()
    out_html, n_agents, n_steps, stop_txt = build_html(root)
    if check:
        if n_agents == 0:
            sys.exit("FAIL: 0 agents parsed from .claude/agents/*.md")
        if n_steps == 0:
            sys.exit("FAIL: 0 steps parsed from .claude/skills/flow/SKILL.md (## 1. Steps)")
        print(f"PASS make-beginning.py --check (agents={n_agents}, steps={n_steps}, stop='{stop_txt}', {len(out_html)} bytes, zero network)")
        return 0
    out = root / "beginning.html"
    out.write_text(out_html, encoding="utf-8")
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

## `tools/make-harness-page.py`

```python
#!/usr/bin/env python3
"""Write the harness overview, once, at generation time: harness.html (open it offline),
docs/HARNESS-OVERVIEW.md (the same content for GitHub, with a Mermaid flow), and
docs/agents.html + docs/flow.html (the team and flow pages, prep-repo look, inline CSS/SVG,
Google Fonts links kept with a system-font fallback).

Static: no reload, no run state. Shows what the harness is, the flow of the day (steps + gates
G1/G2/G3 + the twist branch), the work sheet (what one job goes through), every agent and its
powers, the commands, the safety rules, the cards and the external-AI rule.
Std-lib only, zero network, never reads .env. Sources: .claude/agents/*.md, .claude/commands/*.md,
.claude/settings.json, .claude/skills/flow/SKILL.md (§1 steps, §3 tiers + job rhythm), cards.

Usage:
  python3 tools/make-harness-page.py           # write harness.html + docs/HARNESS-OVERVIEW.md + docs/agents.html + docs/flow.html (run by generate.py)
  python3 tools/make-harness-page.py --check   # build in memory and self-check, write nothing
"""
from __future__ import annotations

import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKILL = ROOT / ".claude" / "skills" / "flow" / "SKILL.md"
E = html.escape


def frontmatter(p: Path) -> dict[str, str]:
    lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
    meta: dict[str, str] = {}
    if lines and lines[0].strip() == "---":
        for ln in lines[1:]:
            if ln.strip() == "---":
                break
            if ":" in ln:
                k, v = ln.split(":", 1)
                meta[k.strip()] = v.strip()
    return meta


def agents() -> list[dict[str, str]]:
    out = []
    for p in sorted((ROOT / ".claude" / "agents").glob("*.md")):
        m = frontmatter(p)
        m["file"] = p.relative_to(ROOT).as_posix()
        out.append(m)
    return out


def commands() -> list[tuple[str, str]]:
    return [("/" + p.stem, frontmatter(p).get("description", ""))
            for p in sorted((ROOT / ".claude" / "commands").glob("*.md"))]


def settings() -> tuple[list[str], list[str]]:
    p = ROOT / ".claude" / "settings.json"
    if not p.exists():
        return [], []
    s = json.loads(p.read_text(encoding="utf-8"))
    hooks = [f"{ev} [{e.get('matcher', '*')}] → {h.get('command', '')}"
             for ev, entries in s.get("hooks", {}).items() for e in entries for h in e.get("hooks", [])]
    return s.get("permissions", {}).get("deny", []), hooks


def section(title_prefix: str) -> list[str]:
    if not SKILL.exists():
        return []
    out, on = [], False
    for ln in SKILL.read_text(encoding="utf-8", errors="replace").splitlines():
        if ln.startswith(title_prefix):
            on = True
            continue
        if on and re.match(r"^##+ ", ln):
            break
        if on:
            out.append(ln)
    return out


def table(lines: list[str]) -> list[list[str]]:
    rows = []
    for ln in lines:
        if ln.startswith("|") and not ln.startswith("|---"):
            rows.append([c.strip() for c in ln.strip().strip("|").split("|")])
    return rows[1:] if rows else []  # drop the header row


def steps() -> list[list[str]]:
    return table(section("## 1. Steps"))


def tiers() -> tuple[list[list[str]], str]:
    lines = section("## 3. Job tiers")
    rhythm, on = [], False
    for ln in lines:
        if ln.startswith("```"):
            if on:
                break
            on = True
            continue
        if on:
            rhythm.append(ln)
    return table(lines), "\n".join(rhythm)


def cards() -> list[tuple[str, str]]:
    out = []
    for p in sorted((ROOT / ".claude" / "skills" / "flow" / "cards").glob("C*.md")):
        first = next((l for l in p.read_text(encoding="utf-8").splitlines() if l.startswith("# ")), p.stem)
        out.append((p.stem, first.lstrip("# ").strip()))
    return out


def inline(md: str) -> str:
    """Markdown cell → safe HTML (keeps `code` and **bold**)."""
    t = E(md)
    t = re.sub(r"`([^`]+)`", r"<code>\1</code>", t)
    return re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", t)


def plain(md: str) -> str:
    return re.sub(r"\*\*([^*]+)\*\*", r"\1", md).replace("`", "")


def gate_of(step: list[str]) -> str:
    m = re.search(r"\bG([123])\b", step[0])
    return f"G{m.group(1)}" if m else ""


ABOUT = ("A Claude Code setup that builds one backend app from a spec given on the day, survives a mid-day "
         "twist, and submits it. The orchestrator (main session) only coordinates; specialised agents make, "
         "break, review and judge. Every job runs on its own branch, is attacked by breaker agents, and is "
         "merged only when green. Three gates (G1 design, G2 twist, G3 submit) are approved by the judge. "
         "Everything is generated from `harness-files/` (see `harness-files/RUNBOOK.md`).")
HUMAN = "The human pastes the `.env` keys, the spec (`/start`) and the twist (`/twist`), and answers `>>> NEED YOU` blocks."
EXT_AI = ("Default: **not allowed**. Muse (architect review) and Gemini (second reviewer at G1 / G2) are used only "
          "when the organizers allow third-party AI (organizer gate D1, settled at `/preflight`) **and** the key is "
          "present. Otherwise Opus reviews alone. Reviewers only advise; the judge decides. Keys stay in `.env`; "
          "no agent reads or prints them.")
JOB_NOTES = [
    "The planner writes one job file `work/jobs/<n>.md`: R ids, contract slice, files allowed, tests that must pass, tier.",
    "Each job gets its own branch `job/J<n>-<slug>` and worktree; the orchestrator never edits app code.",
    "A **new** maker writes the code; the **maker gate** (RED recorded, smoke `/health` 200, full suite green) must pass before any breaker runs.",
    "Breakers attack by tier; failures go back to a new maker with the break report; breakers re-run on the failing area.",
    "Same breaker failure 3 rounds → decision card (fix again / drop and record / escalate); never dropped for security or invariants.",
    "Green → squash-merge to the base branch with STATUS, push, traceability row, one log line.",
]
LIVES = [
    "`CLAUDE.md` — orchestrator rules · `.claude/` agents, commands, hooks, skills",
    "`work/` — spec, plan, job files, gate decisions, `STATUS.md`",
    "`docs/` — contract, decisions, capacity, metrics, twist log · `work/logs/` step-log files",
    "`breaker-tests/` — attack kit · `tools/` reviewers, usage report, pages",
    "`harness.html` + `docs/HARNESS-OVERVIEW.md` — this overview · `beginning.html` (`/preflight`) · `ending.html` (after ALL DONE)",
]


def build() -> tuple[str, str, dict[str, int]]:
    ag, cm, (deny, hooks), sp, (tr, rhythm), cd = agents(), commands(), settings(), steps(), tiers(), cards()

    # ---- HTML ----
    flow_boxes = []
    for r in sp:
        g = gate_of(r)
        cls = "box gate" if g else "box"
        flow_boxes.append(f'<div class="{cls}"><div class="t">{inline(r[0])}</div>'
                          f'<div class="s">{inline(r[1]) if len(r) > 1 else ""}</div>'
                          + (f'<div class="g">{g}</div>' if g else "") + "</div>")
    flow_html = '<span class="arr">→</span>'.join(flow_boxes)
    step_rows = "".join("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>" for r in sp)
    tier_rows = "".join("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>" for r in tr)
    agent_rows = "".join(
        f"<tr><td><b>{E(a.get('name', a['file']))}</b><br><small>{E(a['file'])}</small></td>"
        f"<td>{E(a.get('model', 'default'))}</td><td>{E(a.get('effort', 'default'))}</td>"
        f"<td><small>{E(a.get('tools', 'all'))}</small></td><td>{inline(a.get('description', ''))}</td></tr>"
        for a in ag)
    cmd_rows = "".join(f"<tr><td><code>{E(n)}</code></td><td>{inline(d)}</td></tr>" for n, d in cm)
    li = lambda xs: "".join(f"<li>{inline(x)}</li>" for x in xs)
    page = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harness overview</title>
<style>
body{{font:15px/1.5 -apple-system,system-ui,Segoe UI,sans-serif;margin:0;color:#1d2433;background:#f6f8fb}}
header{{background:#1d2433;color:#fff;padding:18px 28px}} header h1{{margin:0;font-size:22px}}
header p{{margin:4px 0 0;opacity:.85}} header code{{background:#2c3548;color:#fff}} main{{padding:8px 28px 40px;max-width:1300px}}
section{{background:#fff;border:1px solid #e2e7ef;border-radius:10px;padding:14px 18px;margin:16px 0}}
h2{{font-size:17px;margin:0 0 10px}} table{{border-collapse:collapse;width:100%}}
td,th{{border-top:1px solid #edf0f5;padding:6px 8px;text-align:left;vertical-align:top}}
th{{font-size:13px;color:#5b6577}} code{{background:#eef2f8;padding:0 4px;border-radius:4px}}
small{{color:#5b6577}} pre{{background:#f3f5f9;padding:10px;border-radius:8px;overflow:auto;font-size:13px}}
.flow{{display:flex;flex-wrap:wrap;align-items:center;gap:6px}}
.box{{border:1px solid #c9d3e3;border-radius:8px;padding:6px 10px;background:#f8fafd;min-width:110px;position:relative}}
.box .t{{font-weight:600;font-size:14px}} .box .s{{font-size:12px;color:#5b6577}}
.box.gate{{border:2px solid #1d2433;background:#fff}}
.box .g{{position:absolute;top:-10px;right:-8px;background:#1d2433;color:#fff;border-radius:10px;font-size:11px;padding:1px 7px}}
.arr{{color:#8a94a6}} .twist{{margin-top:12px;padding:8px 10px;border:1px dashed #b8860b;border-radius:8px;background:#fffbea}}
</style></head><body>
<header><h1>Harness overview</h1>
<p>Static overview, written once at generation. Live progress: <code>/flow-status</code> and <code>work/STATUS.md</code>.</p></header>
<main>
<section><h2>What this harness is</h2><p>{inline(ABOUT)}</p><p>{inline(HUMAN)}</p></section>

<section><h2>Flow of the day</h2>
<div class="flow">{flow_html}</div>
<div class="twist"><b>Twist branch:</b> at any moment the human types <code>/twist</code> → the running job is parked →
twist-handler writes the delta → architect reviews it → judge approves <b>G2</b> → planner turns it into delta jobs →
they run through the normal job loop below → the flow continues.</div>
<table style="margin-top:12px"><tr><th>Step</th><th>Target (ET)</th><th>Make</th><th>Break / approve</th><th>Output</th></tr>{step_rows}</table></section>

<section><h2>Work sheet — what one job goes through</h2>
<ol>{li(JOB_NOTES)}</ol>
<table><tr><th>Tier</th><th>Contains</th><th>Timebox</th><th>Breakers</th><th>Extra</th></tr>{tier_rows}</table>
<pre>{E(rhythm)}</pre></section>

<section><h2>Agents and their powers</h2>
<table><tr><th>Agent</th><th>Model</th><th>Effort</th><th>Tools</th><th>Job</th></tr>{agent_rows}</table></section>

<section><h2>Commands (type in the main window)</h2><table>{cmd_rows}</table></section>

<section><h2>External AI reviewers</h2><p>{inline(EXT_AI)}</p></section>

<section><h2>Safety rules (enforced by the machine)</h2>
<p><b>Blocked actions</b></p><ul>{"".join(f"<li><code>{E(d)}</code></li>" for d in deny)}</ul>
<p><b>Hooks</b></p><ul>{"".join(f"<li><code>{E(h)}</code></li>" for h in hooks)}</ul>
<p>Only the breaker agents may write <code>breaker-tests/</code>; nobody may edit the hooks or settings.</p></section>

<section><h2>Trigger cards (switched on by the planner from spec signals)</h2>
<ul>{"".join(f"<li><b>{E(k)}</b> — {E(t)}</li>" for k, t in cd)}</ul></section>

<section><h2>Where things live</h2><ul>{li(LIVES)}</ul></section>
</main></body></html>
"""

    # ---- Markdown twin (GitHub renders the Mermaid block) ----
    ids = [f"S{i}" for i in range(len(sp))]
    nodes = []
    for i, r in zip(ids, sp):
        label = plain(r[0]).replace('"', "'")
        g = gate_of(r)
        nodes.append(f'  {i}{"{{" if g else "["}"{label}"{"}}" if g else "]"}')
    links = [f"  {a} --> {b}" for a, b in zip(ids, ids[1:])]
    twist_from = next((ids[i] for i, r in enumerate(sp) if plain(r[0]).lower().startswith("5")), ids[0] if ids else "S0")
    twist_to = next((ids[i] for i, r in enumerate(sp) if gate_of(r) == "G2"), twist_from)
    mermaid = "\n".join(["flowchart LR", *nodes, *links,
                         f'  T(["/twist (any time)"]) -.-> {twist_to}', f"  {twist_from} -.-> T"])
    md_row = lambda r: "| " + " | ".join(c.replace("|", "\\|") for c in r) + " |"
    md = "\n".join([
        "# Harness overview", "",
        "_Static overview, written once by `tools/make-harness-page.py` at generation (same content as `harness.html`)._", "",
        "## What this harness is", "", ABOUT, "", HUMAN, "",
        "## Flow of the day", "", "```mermaid", mermaid, "```", "",
        "Twist branch: `/twist` → park the running job → twist-handler delta → architect → judge **G2** → planner delta jobs → normal job loop.", "",
        "| Step | Target (ET) | Make | Break / approve | Output |", "|---|---|---|---|---|", *[md_row(r) for r in sp], "",
        "## Work sheet — what one job goes through", "", *[f"{n}. {t}" for n, t in enumerate(JOB_NOTES, 1)], "",
        "| Tier | Contains | Timebox | Breakers | Extra |", "|---|---|---|---|---|", *[md_row(r) for r in tr], "",
        "```", rhythm, "```", "",
        "## Agents and their powers", "", "| Agent | Model | Effort | Tools | Job |", "|---|---|---|---|---|",
        *[md_row([a.get("name", a["file"]), a.get("model", "default"), a.get("effort", "default"),
                  a.get("tools", "all"), a.get("description", "")]) for a in ag], "",
        "## Commands", "", "| Command | What it does |", "|---|---|", *[md_row([f"`{n}`", d]) for n, d in cm], "",
        "## External AI reviewers", "", EXT_AI, "",
        "## Safety rules (enforced by the machine)", "", "Blocked actions:", "", *[f"- `{d}`" for d in deny], "",
        "Hooks:", "", *[f"- `{h}`" for h in hooks], "",
        "## Trigger cards", "", *[f"- **{k}** — {t}" for k, t in cd], "",
        "## Where things live", "", *[f"- {x}" for x in LIVES], "",
    ])
    return page, md, {"agents": len(ag), "commands": len(cm), "steps": len(sp), "tiers": len(tr), "cards": len(cd)}


# --- docs/agents.html + docs/flow.html (prep-repo look, embedded verbatim) ---
# Single-file pages: inline CSS + inline SVG, no local assets. Google Fonts links are kept
# (Q12 (a)); every font stack also has a system-font fallback, so the pages stay readable offline.
AGENTS_HTML = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<meta name="color-scheme" content="dark">\n<link rel="icon" href="data:,">\n<title>The Team — felix-harness</title>\n<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@600;700;800;900&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@600;700&display=swap" rel="stylesheet">\n<style>\n  :root{\n    --bg:#0d0f14; --bg2:#12141c; --card:#171a23; --card2:#1c1f2a; --line:#2a2e3d; --line2:#34384c;\n    --text:#f5f6fa; --muted:#c6ccd9; --dim:#a3abc0;\n    --coordinate:#f5b83d; --make:#2dd4a8; --break:#ff5a5a; --approve:#a78bfa; --advise:#5ab0ff; --record:#c9a86a;\n    color-scheme:dark;\n  }\n  *{box-sizing:border-box}\n  html,body{margin:0;background:var(--bg);color:var(--text);font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}\n  a{color:inherit}\n  .wrap{max-width:1240px;margin:0 auto;padding:28px 18px 36px}\n  /* HEADER */\n  .top{border:1px solid var(--line);background:radial-gradient(900px 300px at 15% -50px, rgba(245,184,61,.16), transparent 60%),radial-gradient(700px 260px at 90% -40px, rgba(90,176,255,.14), transparent 60%),var(--bg2);border-radius:20px;padding:28px 26px 22px;overflow:hidden}\n  .kicker{font-family:"JetBrains Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--coordinate);font-weight:700}\n  h1{font-family:Archivo,sans-serif;font-size:56px;line-height:.95;letter-spacing:-.02em;margin:10px 0 8px;font-weight:900}\n  h1 span{color:var(--coordinate)}\n  .sub{font-size:17px;line-height:1.65;color:#e4e7f0;max-width:720px;margin:0;font-weight:500}\n  .sub b{color:#fff}\n  .gates{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}\n  .gate{font-family:"JetBrains Mono",monospace;font-size:12px;font-weight:700;padding:8px 11px;border:1px solid var(--line2);border-radius:999px;background:#0f1118;color:#e8eaf2}\n  .gate i{font-style:normal;color:var(--coordinate)}\n  /* STATS */\n  .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:12px}\n  .stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 15px}\n  .stat label{display:block;font-family:"JetBrains Mono",monospace;font-size:10px;letter-spacing:.13em;text-transform:uppercase;color:var(--dim);font-weight:700;margin-bottom:6px}\n  .stat strong{display:block;font-family:Archivo,sans-serif;font-size:24px;line-height:1;font-weight:800;letter-spacing:-.01em}\n  .stat p{margin:6px 0 0;font-size:13px;line-height:1.6;color:var(--muted)}\n  .stat.red strong{color:#ff7a7a}.stat.green strong{color:#4ade80}.stat.amber strong{color:var(--coordinate)}.stat.blue strong{color:#7cc0ff}\n  /* LEGEND */\n  .legend{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:20px 2px 14px}\n  .legend span{font-size:12px;color:var(--dim);font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin-right:2px}\n  .pill{font-family:"JetBrains Mono",monospace;font-size:11px;font-weight:700;padding:6px 9px;border-radius:999px;border:1px solid var(--line);background:#14161f}\n  .dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;vertical-align:1px}\n  /* FACTIONS */\n  .faction{margin-top:30px}\n  .faction-head{position:relative;display:flex;align-items:flex-end;justify-content:space-between;gap:14px 26px;flex-wrap:wrap;border-radius:16px;padding:24px 24px 20px;margin-bottom:14px;overflow:hidden}\n  .faction-kicker{font-family:"JetBrains Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;font-weight:700}\n  .faction-head h2{font-family:Archivo,sans-serif;font-size:42px;line-height:.95;letter-spacing:-.01em;margin:6px 0 0;font-weight:900}\n  .faction-desc{margin:0;font-size:15px;line-height:1.65;color:#e4e7f0;font-weight:500;max-width:560px;flex:1;min-width:240px}\n  .faction-count{font-family:"JetBrains Mono",monospace;font-size:12px;font-weight:800;padding:9px 12px;border-radius:999px;white-space:nowrap}\n  .faction.attack .faction-head{background:linear-gradient(100deg,rgba(255,70,60,.24),rgba(255,90,40,.07) 55%,rgba(255,70,60,.02)),#180d10;border:1px solid #6e272b}\n  .faction.attack .faction-head::before{content:"";position:absolute;top:0;left:0;right:0;height:6px;background:repeating-linear-gradient(45deg,#ff5a3c 0 14px,#1a0d0d 14px 28px)}\n  .faction.attack .faction-kicker{color:#ff8a7a}\n  .faction.attack .faction-count{background:#ff5a3c;color:#1c0a06}\n  .faction.defense .faction-head{background:linear-gradient(100deg,rgba(70,140,255,.22),rgba(70,140,255,.05) 55%,rgba(70,140,255,.02)),#0d1420;border:1px solid #2b4a73}\n  .faction.defense .faction-kicker{color:#7cc0ff}\n  .faction.defense .faction-count{background:#3d7bd6;color:#eaf4ff}\n  @media(max-width:600px){.faction-head h2{font-size:34px}.faction-head{padding:20px 18px 16px}}\n  /* GRID */\n  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}\n  .card{background:linear-gradient(180deg,var(--card2),var(--card));border:1px solid var(--line);border-radius:18px;overflow:hidden;display:flex;flex-direction:column}\n  .card:hover{border-color:var(--line2)}\n  .card.coordinate{--side:var(--coordinate)} .card.make{--side:var(--make)} .card.break{--side:var(--break)} .card.approve{--side:var(--approve)} .card.advise{--side:var(--advise)} .card.record{--side:var(--record)}\n  .art{position:relative;display:flex;justify-content:center;padding:18px 18px 0}\n  .art::before{content:"";position:absolute;inset:0 0 28px;background:color-mix(in srgb, var(--side) 13%, transparent);border-bottom:1px solid var(--line)}\n  .avatar{position:relative;width:148px;height:148px;border-radius:16px;overflow:hidden;border:2px solid color-mix(in srgb, var(--side) 65%, #fff 0%);box-shadow:0 10px 28px rgba(0,0,0,.45);flex:none;background:#222}\n  .avatar svg{width:100%;height:100%;display:block}\n  .count{position:absolute;top:12px;right:12px;z-index:2;font-family:"JetBrains Mono",monospace;font-size:12px;font-weight:800;background:#0b0c10;border:1px solid var(--line2);color:#fff;border-radius:999px;padding:7px 9px}\n  .count em{font-style:normal;color:var(--side)}\n  .body{padding:16px 17px 17px;display:flex;flex-direction:column;gap:12px;flex:1}\n  .name-row{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}\n  .mono{font-family:"JetBrains Mono",monospace;font-size:20px;font-weight:800;letter-spacing:-.02em;line-height:1.05;word-break:break-word}\n  .job{font-size:14px;color:#d8dce9;font-weight:600;margin-top:4px;line-height:1.5}\n  .badges{display:flex;flex-wrap:wrap;gap:6px}\n  .badge{font-family:"JetBrains Mono",monospace;font-size:10.5px;font-weight:700;letter-spacing:.04em;padding:6px 8px;border-radius:999px;border:1px solid var(--line2);background:#10121a;color:#dfe2ee;white-space:nowrap}\n  .badge.side{color:#0b0c10;background:var(--side);border-color:transparent}\n  .badge.opus{background:#2b2110;color:#ffd479;border-color:#6b5316}\n  .badge.haiku{background:#1e2a24;color:#9be8c3;border-color:#2f5a44}\n  .section{border-top:1px solid var(--line);padding-top:10px}\n  .section h3{margin:0 0 5px;font-family:"JetBrains Mono",monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--side)}\n  .section.weak h3{color:#ff9a9a}\n  .section p{margin:0;font-size:14px;line-height:1.7;color:#eceef5}\n  .section.weak p{color:#ccd1e0}\n  .steps{margin-top:auto;border-top:1px solid var(--line);padding-top:10px}\n  .steps h3{margin:0 0 7px;font-family:"JetBrains Mono",monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--dim)}\n  .steps ol{margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:6px}\n  .steps li{font-size:12px;font-weight:600;background:#10121a;border:1px solid var(--line);border-radius:999px;padding:6px 8px;color:#dde1ee}\n  .steps li b{color:var(--side);font-family:"JetBrains Mono",monospace;margin-right:4px}\n  footer{margin-top:18px;border:1px solid var(--line);background:var(--bg2);border-radius:14px;padding:15px 17px;display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap}\n  footer p{margin:0;font-size:13.5px;line-height:1.65;color:var(--muted)}\n  footer p b{color:#fff}\n  footer code{font-family:"JetBrains Mono",monospace;font-size:12px;color:#ffd479;background:#1c1a12;border:1px solid #3a331c;padding:2px 5px;border-radius:6px}\n  @media(max-width:980px){.grid{grid-template-columns:repeat(2,1fr)}.stats{grid-template-columns:repeat(2,1fr)}h1{font-size:44px}}\n  @media(max-width:600px){.wrap{padding:16px 12px 28px}.top{padding:22px 18px 18px}h1{font-size:40px}.sub{font-size:15.5px}.grid{grid-template-columns:1fr}.stats{grid-template-columns:1fr 1fr}.avatar{width:132px;height:132px}.stat strong{font-size:20px}}\n</style>\n</head>\n<body>\n<div class="wrap">\n  <header class="top">\n    <div class="kicker">felix-harness · character roster</div>\n    <h1>The <span>Team</span></h1>\n    <p class="sub"><b>11 roles. 1 orchestrator + 10 agents. 3 gates: G1 design · G2 twist · G3 submit.</b><br>Two factions over one app: <b>Attack</b> tries to break it — <b>Defense</b> builds it and keeps it standing. Spec in, working app + evidence out.</p>\n    <div class="gates"><span class="gate"><i>G1</i> DESIGN</span><span class="gate"><i>G2</i> TWIST</span><span class="gate"><i>G3</i> SUBMIT</span><span class="gate">PRACTICE RUN · v1.1.0</span></div>\n  </header>\n\n  <section class="stats" aria-label="Practice run numbers">\n    <div class="stat amber"><label>Practice run</label><strong>22 jobs · 4h54m</strong><p>Whole app built &amp; broken in one run.</p></div>\n    <div class="stat red"><label>Test-breaker · G3</label><strong>460 / 0 / 0</strong><p>Checks run / failures let through / 5xx.</p></div>\n    <div class="stat red"><label>Security-breaker · G3</label><strong>191 / 0 / 0</strong><p>Attacks run / breaches let through / —</p></div>\n    <div class="stat blue"><label>Load · measured at G3</label><strong>p95 &lt; 300 ms</strong><p>Sustained. Spike &lt; 1 s. Load 0×5xx.</p></div>\n  </section>\n\n  <div class="legend"><span>Sides</span>\n    <span class="pill"><i class="dot" style="background:var(--coordinate)"></i>COORDINATE</span>\n    <span class="pill"><i class="dot" style="background:var(--make)"></i>MAKE</span>\n    <span class="pill"><i class="dot" style="background:var(--break)"></i>BREAK</span>\n    <span class="pill"><i class="dot" style="background:var(--approve)"></i>APPROVE</span>\n    <span class="pill"><i class="dot" style="background:var(--advise)"></i>ADVISE</span>\n    <span class="pill"><i class="dot" style="background:var(--record)"></i>RECORD</span>\n  </div>\n\n  <main>\n\n  <section class="faction attack">\n    <div class="faction-head">\n      <div>\n        <div class="faction-kicker">Attack · The breakers</div>\n        <h2>ATTACK</h2>\n      </div>\n      <p class="faction-desc">They try to break the app before anyone else can — smashing contracts, attacking security, and reading the docs like a stranger judge.</p>\n      <span class="faction-count">3 AGENTS</span>\n    </div>\n    <div class="grid">\n      <!-- 7 TEST-BREAKER -->\n      <article class="card break">\n        <div class="art"><span class="count">COUNT <em>×1 / JOB</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Test Breaker, a fierce bandit general with spiky bright red hair, a cheek scar and an angry toothy grin in dark spiked armour, on a fiery red flame background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#450a0a"/><path d="M20 200c-8-28 4-44 0-66 14 12 18 24 16 38 8-20 4-36 14-50 2 18 10 26 20 32-6 14-4 30 2 46zM150 200c-4-16-2-32 4-46 10-6 18-14 20-32 10 14 6 30 14 50 2-14 8-26 16-38-4 22 8 38 0 66z" fill="#dc2626" opacity=".55"/><path d="M52 200c-4-18 2-30 0-44 8 8 10 16 10 26 6-12 4-22 10-30 2 12 6 18 12 22-4 8-2 16 2 26zM118 200c-4-10-2-18 2-26 6-4 10-10 12-22 6 8 4 18 10 30 0-10 2-18 10-26-2 14 4 26 0 44z" fill="#f97316" opacity=".7"/><path d="M16 200c6-40 40-54 84-54s78 14 84 54z" fill="#1f1215"/><path d="M16 200c6-40 40-54 84-54s78 14 84 54l-18-8c-40-10-92-10-132 0z" fill="#374151"/><path d="M44 162l14 10-6 14-16-8zM156 162l-14 10 6 14 16-8zM92 152h16l-8 16z" fill="#9ca3af"/><rect x="86" y="118" width="28" height="30" rx="7" fill="#8a4f26"/><path d="M54 54h92l-4 56-20 32H78L58 110z" fill="#b0622f"/><path d="M44 84l6-38 14 18 10-32 13 24 13-30 12 26 15-22 9 26 16-16 6 36-20-20c-24 8-46 8-70-2z" fill="#dc2626"/><path d="M48 80l-4 22 12-10M152 80l4 22-12-10" fill="#b91c1c"/><ellipse cx="80" cy="94" rx="9" ry="7" fill="#fff"/><ellipse cx="120" cy="94" rx="9" ry="7" fill="#fff"/><circle cx="80" cy="95" r="4" fill="#450a0a"/><circle cx="120" cy="95" r="4" fill="#450a0a"/><circle cx="80" cy="95" r="1.6" fill="#ff5a5a"/><circle cx="120" cy="95" r="1.6" fill="#ff5a5a"/><path d="M62 78l28 8M138 78l-28 8" stroke="#450a0a" stroke-width="6" stroke-linecap="round"/><path d="M126 104l12 16M138 104l-12 16" stroke="#7f1d1d" stroke-width="3" stroke-linecap="round"/><path d="M80 126c12-8 28-8 40 0l-6 12H86z" fill="#fff" stroke="#450a0a" stroke-width="2"/><path d="M94 126v10M106 126v10" stroke="#d6d3d1" stroke-width="2"/><path d="M24 152l30-8 7 20-30 8z" fill="#fef3c7" stroke="#b45309" stroke-width="2"/><path d="M32 156l16-4M34 165l16-4" stroke="#dc2626" stroke-width="2.5"/></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">test-breaker</div><div class="job">Contract Breaker</div></div>\n          <div class="badges"><span class="badge side">◆ BREAK</span><span class="badge">SONNET</span><span class="badge">×1 PER JOB · + G3 RERUN</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Attacks every job: contract, edge cases, concurrency, load. Practice run: <b>460 / 0 / 0</b>.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Breaks only. Every find goes back to a maker — it never patches.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Contract</li><li><b>2</b>Edge + race</li><li><b>3</b>Load</li><li><b>4</b>Report</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 8 SECURITY-BREAKER -->\n      <article class="card break">\n        <div class="art"><span class="count">COUNT <em>×1 / JOB</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Security Breaker, a mysterious hooded hacker with glowing green eyes, face half in shadow and a black mask, on a dark green matrix code background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#03170b"/><g font-family="monospace" font-weight="700" fill="#22c55e"><text x="12" y="30" font-size="13" opacity=".8">01</text><text x="34" y="62" font-size="11" opacity=".5">10</text><text x="8" y="102" font-size="12" opacity=".6">&lt;/&gt;</text><text x="158" y="34" font-size="12" opacity=".7">{;}</text><text x="168" y="76" font-size="11" opacity=".5">01</text><text x="160" y="118" font-size="13" opacity=".8">##</text><text x="20" y="150" font-size="11" opacity=".45">101</text><text x="166" y="162" font-size="11" opacity=".5">011</text><text x="44" y="20" font-size="10" opacity=".4">0101</text><text x="130" y="16" font-size="10" opacity=".4">110</text></g><path d="M24 200c6-34 36-48 76-48s70 14 76 48z" fill="#0a2013"/><path d="M40 108C34 52 62 18 100 18s66 34 60 90l-12 52H52z" fill="#10291a" stroke="#1d4d2e" stroke-width="2"/><path d="M52 104C50 62 72 38 100 38s50 24 48 66l-8 36H60z" fill="#050d08"/><ellipse cx="100" cy="98" rx="36" ry="40" fill="#c98a5a"/><path d="M64 98a36 40 0 0 1 72 0v42H64z" fill="#000" opacity=".42"/><path d="M100 58a36 40 0 0 1 36 40v42h-36z" fill="#000" opacity=".55"/><path d="M62 84c6-20 20-28 38-28s32 8 38 28c-10-12-14-16-18-22-12 6-28 6-40 0-6 6-12 14-18 22z" fill="#050807"/><ellipse cx="83" cy="100" rx="10" ry="6" fill="#22c55e"/><ellipse cx="117" cy="100" rx="10" ry="6" fill="#22c55e"/><circle cx="83" cy="100" r="2.5" fill="#052e12"/><circle cx="117" cy="100" r="2.5" fill="#052e12"/><ellipse cx="83" cy="100" rx="13" ry="9" fill="none" stroke="#22c55e" stroke-width="1" opacity=".5"/><ellipse cx="117" cy="100" rx="13" ry="9" fill="none" stroke="#22c55e" stroke-width="1" opacity=".5"/><path d="M66 86l26-5M108 81l26 5" stroke="#000" stroke-width="5" stroke-linecap="round"/><path d="M74 120h52v16c0 8-10 12-26 12s-26-4-26-12z" fill="#050807" stroke="#22c55e" stroke-width="1.5"/><path d="M84 128h32" stroke="#22c55e" stroke-width="2.5"/><circle cx="100" cy="128" r="3" fill="#22c55e"/></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">security-breaker</div><div class="job">Security Attacker</div></div>\n          <div class="badges"><span class="badge side">◆ BREAK</span><span class="badge">SONNET</span><span class="badge">×1 PER JOB · + G3 RERUN</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>The attacker that never sleeps: auth, IDOR, injection, dirty input. Practice run: <b>191 / 0 / 0</b>.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Attacks only. Finds the hole — a maker has to close it.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Auth</li><li><b>2</b>IDOR</li><li><b>3</b>Injection</li><li><b>4</b>Report</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 9 DOC-REVIEWER -->\n      <article class="card break">\n        <div class="art"><span class="count">COUNT <em>×1</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Doc Reviewer, a strict examiner with a tight dark bun and narrow rectangular glasses, pursed lips, holding a checklist and red pen, on a burgundy ruled-paper background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#38101f"/><path d="M0 36h200M0 64h200M0 92h200M0 120h200M0 148h200M0 176h200" stroke="#f472b6" stroke-width="1.5" opacity=".22"/><path d="M22 14l8 8M30 14l-8 8M170 42l8 8M178 42l-8 8" stroke="#ff5a5a" stroke-width="2.5" opacity=".6" stroke-linecap="round"/><path d="M24 200c6-34 36-48 76-48s70 14 76 48z" fill="#292524"/><path d="M78 152l22 14 22-14-2 48H80z" fill="#f5f5f4"/><path d="M96 164h8v36h-8z" fill="#7f1d1d"/><rect x="89" y="120" width="22" height="28" rx="7" fill="#d99a68"/><path d="M63 52h74l-3 56-16 32H82L66 108z" fill="#f5c396"/><circle cx="100" cy="30" r="15" fill="#1c1410"/><path d="M57 68c-5-30 16-48 43-48s48 18 43 48l-9-28c-16 7-36 9-54 3z" fill="#1c1410"/><ellipse cx="82" cy="93" rx="7" ry="10" fill="#fff"/><ellipse cx="118" cy="93" rx="7" ry="10" fill="#fff"/><circle cx="82" cy="96" r="3.8" fill="#331525"/><circle cx="118" cy="96" r="3.8" fill="#331525"/><rect x="66" y="82" width="32" height="22" rx="3" fill="none" stroke="#111827" stroke-width="3"/><rect x="102" y="82" width="32" height="22" rx="3" fill="none" stroke="#111827" stroke-width="3"/><path d="M98 90h4M66 88l-10-4M134 88l10-4" stroke="#111827" stroke-width="3"/><path d="M69 76l19-2M113 76l17 2" stroke="#1c1410" stroke-width="4" stroke-linecap="round"/><path d="M92 126h16" stroke="#991b1b" stroke-width="4" stroke-linecap="round"/><g transform="rotate(6 158 162)"><rect x="140" y="134" width="38" height="52" rx="4" fill="#fffbeb" stroke="#b45309" stroke-width="2"/><rect x="150" y="128" width="18" height="10" rx="3" fill="#9ca3af"/><path d="M147 152l5 5 9-10M147 168l5 5 9-10" stroke="#16a34a" stroke-width="2.5" fill="none"/><path d="M166 150l7 7M173 150l-7 7" stroke="#dc2626" stroke-width="2.5" stroke-linecap="round"/></g><path d="M22 138l20 8-4 8-18-4z" fill="#dc2626" transform="rotate(-18 32 146)"/><circle cx="20" cy="132" r="4" fill="#fca5a5"/></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">doc-reviewer</div><div class="job">Docs Reviewer</div></div>\n          <div class="badges"><span class="badge side">◆ BREAK</span><span class="badge">SONNET</span><span class="badge">×1 · MAX 2 ROUNDS</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Reads the repo like a stranger judge and scores the docs checklist — if it can\'t follow it, it fails.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Docs only. Never touches app code, never softens a fail.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Read cold</li><li><b>2</b>Score checklist</li><li><b>3</b>Send fixes</li></ol></div>\n        </div>\n      </article>\n    </div>\n  </section>\n\n  <section class="faction defense">\n    <div class="faction-head">\n      <div>\n        <div class="faction-kicker">Defense · The builders &amp; the shield</div>\n        <h2>DEFENSE</h2>\n      </div>\n      <p class="faction-desc">They build the app and protect it — reading the spec, planning, coding, reviewing and judging, so nothing weak gets past the gates.</p>\n      <span class="faction-count">8 AGENTS</span>\n    </div>\n    <div class="grid">\n      <!-- 1 ORCHESTRATOR -->\n      <article class="card coordinate">\n        <div class="art"><span class="count">COUNT <em>×1</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Flow Orchestrator, a sharp-jawed commander in a blue uniform with gold epaulettes and a headset, on a navy radar background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#16294d"/><circle cx="100" cy="88" r="70" fill="none" stroke="#3d6db5" stroke-width="1.5" opacity=".5"/><circle cx="100" cy="88" r="48" fill="none" stroke="#3d6db5" stroke-width="1.5" opacity=".5"/><circle cx="100" cy="88" r="26" fill="none" stroke="#3d6db5" stroke-width="1.5" opacity=".5"/><path d="M100 88 L148 40" stroke="#5b93e0" stroke-width="2" opacity=".7"/><circle cx="148" cy="40" r="3" fill="#f5b83d"/><path d="M14 200c4-34 30-48 60-52l26-4 26 4c30 4 56 18 60 52z" fill="#1d3a6b" stroke="#0d1c38" stroke-width="2"/><path d="M74 148l26 22 26-22-6-6-20 14-20-14z" fill="#f8fafc"/><path d="M96 156h8l4 20-8 12-8-12z" fill="#b91c1c"/><path d="M28 168l34-12 8 12-36 12zM172 168l-34-12-8 12 36 12z" fill="#f5b83d" stroke="#92600a" stroke-width="1.5"/><path d="M86 118h28l4 32H82z" fill="#d99a68"/><path d="M62 52h76l-3 58-17 28H82L65 110z" fill="#e8a878"/><path d="M60 56c-2-26 16-40 40-40s42 14 40 40l-8-24c-20 6-44 6-62-2z" fill="#111827"/><path d="M60 56l-4 30 8-6M140 56l4 30-8-6" fill="#111827"/><ellipse cx="82" cy="88" rx="8" ry="6" fill="#fff"/><ellipse cx="118" cy="88" rx="8" ry="6" fill="#fff"/><circle cx="82" cy="89" r="3.5" fill="#1e3a5f"/><circle cx="118" cy="89" r="3.5" fill="#1e3a5f"/><path d="M70 76l22-3M108 73l22 3" stroke="#111" stroke-width="4" stroke-linecap="round"/><path d="M90 122h20" stroke="#7c2d12" stroke-width="3.5" stroke-linecap="round"/><path d="M48 84a54 54 0 0 1 104 0" fill="none" stroke="#0b0f18" stroke-width="8"/><rect x="40" y="78" width="16" height="28" rx="7" fill="#0b0f18" stroke="#f5b83d" stroke-width="1.5"/><rect x="144" y="78" width="16" height="28" rx="7" fill="#0b0f18" stroke="#f5b83d" stroke-width="1.5"/><path d="M152 106c0 16-12 22-28 24" fill="none" stroke="#0b0f18" stroke-width="4"/><circle cx="122" cy="131" r="5" fill="#f5b83d"/><text x="100" y="196" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="#f5b83d">★ ★ ★</text></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="name-row"><div class="mono">orchestrator</div></div><div class="job">Flow Orchestrator — Main session</div></div>\n          <div class="badges"><span class="badge side">◆ COORDINATE</span><span class="badge">MAIN SESSION</span><span class="badge">×1 · WHOLE RUN</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Coordinates everything: intake, dispatch, gate order, commits. The only one who sees the whole run.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Never writes code. If it codes, the separation of roles breaks.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Intake spec</li><li><b>2</b>Dispatch jobs</li><li><b>3</b>Move gates</li><li><b>4</b>Commit</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 4 MAKER -->\n      <article class="card make">\n        <div class="art"><span class="count">COUNT <em>×1 / JOB</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Maker, a cheerful builder with messy brown hair, freckles and a big grin, wearing a yellow hard hat and blue overalls, on a hazard-stripe construction background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#5a3405"/><path d="M-20 30l40-40M20 50l40-40M60 70l40-40M100 90l40-40M140 110l40-40M180 130l40-40" stroke="#facc15" stroke-width="10" opacity=".22"/><circle cx="100" cy="90" r="64" fill="#fb923c" opacity=".18"/><path d="M20 200c6-36 38-50 80-50s74 14 80 50z" fill="#9a3412"/><path d="M62 152h76l10 48H52z" fill="#2563eb"/><path d="M62 152l14 48M138 152l-14 48" stroke="#1e40af" stroke-width="10"/><circle cx="76" cy="168" r="4" fill="#facc15"/><circle cx="124" cy="168" r="4" fill="#facc15"/><path d="M78 156h44v16H78z" fill="#f97316"/><rect x="88" y="120" width="24" height="30" rx="8" fill="#a85f30"/><ellipse cx="100" cy="94" rx="48" ry="45" fill="#d98a52"/><path d="M56 72l10-16 8 12 10-18 10 14 12-16 8 14 12-10 6 18-16-8c-12 4-24 4-36 0z" fill="#5b3410"/><path d="M48 70a52 40 0 0 1 104 0z" fill="#facc15" stroke="#ca8a04" stroke-width="2"/><rect x="38" y="66" width="124" height="11" rx="5" fill="#eab308"/><ellipse cx="80" cy="98" rx="9" ry="7" fill="#fff"/><ellipse cx="120" cy="98" rx="9" ry="7" fill="#fff"/><circle cx="80" cy="99" r="4" fill="#2b1608"/><circle cx="120" cy="99" r="4" fill="#2b1608"/><path d="M68 86l20-3M112 83l20 3" stroke="#5b3410" stroke-width="4" stroke-linecap="round"/><path d="M64 110l4 2M72 114l4 2M128 110l4 2M120 114l4 2M68 106l3 2M132 106l3 2" stroke="#8a4a1f" stroke-width="2.5" stroke-linecap="round"/><path d="M82 122c8 10 28 10 36 0l-4 10H86z" fill="#fff" stroke="#7c2d12" stroke-width="2"/><circle cx="62" cy="112" r="7" fill="#ff9d7a" opacity=".8"/><circle cx="138" cy="112" r="7" fill="#ff9d7a" opacity=".8"/><path d="M156 148l20 20M168 140l14 14-8 8-14-14z" fill="#cbd5e1" stroke="#64748b" stroke-width="2"/></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">maker</div><div class="job">Job Builder</div></div>\n          <div class="badges"><span class="badge side">◆ MAKE</span><span class="badge">SONNET</span><span class="badge">×1 PER JOB · 22 IN PRACTICE</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Codes + tests exactly one job, end to end. Parallel copies build the whole app job by job.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>One job only. No scope creep, no touching another job\'s files.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Take 1 job</li><li><b>2</b>Code</li><li><b>3</b>Test</li><li><b>4</b>Hand to breakers</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 2 READER -->\n      <article class="card make">\n        <div class="art"><span class="count">COUNT <em>×1</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Reader, a scholar with neat black bob hair and large round gold glasses holding an open book, on a deep teal library background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#0d3830"/><path d="M14 18h44M14 34h44M142 18h44M142 34h44M14 158h30M156 158h30" stroke="#2dd4a8" stroke-width="2" opacity=".3" stroke-linecap="round"/><rect x="10" y="52" width="10" height="66" rx="2" fill="#7c3f16" opacity=".7"/><rect x="24" y="46" width="10" height="72" rx="2" fill="#1e4d7a" opacity=".7"/><rect x="166" y="46" width="10" height="72" rx="2" fill="#7f1d1d" opacity=".7"/><path d="M24 200c6-32 34-46 76-46s70 14 76 46z" fill="#5b3a5e"/><path d="M76 152l24 14 24-14v48H76z" fill="#f3e9c8"/><rect x="88" y="120" width="24" height="28" rx="8" fill="#f0c8a0"/><ellipse cx="100" cy="90" rx="44" ry="48" fill="#ffe3c2"/><path d="M54 92c-6-38 16-60 46-60s52 22 46 60l-6 28h-10l-2-42c-8 4-18 6-28 6s-20-2-28-6l-2 42H60z" fill="#14161c"/><ellipse cx="82" cy="94" rx="9" ry="11" fill="#fff"/><ellipse cx="118" cy="94" rx="9" ry="11" fill="#fff"/><circle cx="82" cy="97" r="5" fill="#134e4a"/><circle cx="118" cy="97" r="5" fill="#134e4a"/><circle cx="84" cy="94" r="1.8" fill="#fff"/><circle cx="120" cy="94" r="1.8" fill="#fff"/><circle cx="82" cy="94" r="17" fill="none" stroke="#c9a227" stroke-width="3"/><circle cx="118" cy="94" r="17" fill="none" stroke="#c9a227" stroke-width="3"/><path d="M99 94h2M65 92l-9-3M135 92l9-3" stroke="#c9a227" stroke-width="3"/><path d="M72 78c6-3 14-3 20 0M108 78c6-3 14-3 20 0" stroke="#14161c" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M91 122c6 5 12 5 18 0" stroke="#b45a3c" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M46 172l54-12 54 12v28l-54-11-54 11z" fill="#fff7d6" stroke="#92600a" stroke-width="2.5"/><path d="M100 160v29M58 176l30-6M58 186l30-6M112 170l30 6M112 180l30 6" stroke="#b8a888" stroke-width="2" stroke-linecap="round"/></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">reader</div><div class="job">Spec Reader</div></div>\n          <div class="badges"><span class="badge side">◆ MAKE</span><span class="badge">SONNET</span><span class="badge">×1 · WHOLE RUN</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Turns the spec into requirements — every line becomes R / A items nothing can quietly skip.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Reads only. Does not design, does not code, does not judge.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Read spec</li><li><b>2</b>Extract R/A</li><li><b>3</b>Flag traps</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 3 PLANNER -->\n      <article class="card make">\n        <div class="art"><span class="count">COUNT <em>×1</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Planner, a cool strategist with slicked-back silver hair and a half-lidded smirk holding a chess knight, on a chessboard background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#23232f"/><g opacity=".16" fill="#e5e7eb"><rect x="0" y="0" width="25" height="25"/><rect x="50" y="0" width="25" height="25"/><rect x="100" y="0" width="25" height="25"/><rect x="150" y="0" width="25" height="25"/><rect x="25" y="25" width="25" height="25"/><rect x="75" y="25" width="25" height="25"/><rect x="125" y="25" width="25" height="25"/><rect x="175" y="25" width="25" height="25"/><rect x="0" y="150" width="25" height="25"/><rect x="50" y="150" width="25" height="25"/><rect x="100" y="150" width="25" height="25"/><rect x="150" y="150" width="25" height="25"/></g><path d="M26 200c6-34 34-48 74-48s68 14 74 48z" fill="#191924"/><path d="M78 150l22 18 22-18-4 50H82z" fill="#e5e7eb"/><path d="M97 166h6l5 34h-16z" fill="#374151"/><rect x="89" y="118" width="22" height="30" rx="7" fill="#d99a68"/><path d="M66 46h68l-4 62-16 34H86L70 108z" fill="#f0b98a"/><path d="M62 62c-2-30 16-46 40-46 26 0 40 18 36 48l-10-26c-16 4-40 2-56-6z" fill="#d7dce6"/><path d="M64 60l-3 26 10-14M136 60l4 24-11-12" fill="#c3cad8"/><path d="M72 86h22M106 86h22" stroke="#fff" stroke-width="7" stroke-linecap="round"/><path d="M74 86h18M108 86h18" stroke="#26324a" stroke-width="3.5" stroke-linecap="round"/><circle cx="86" cy="87" r="2.5" fill="#d7dce6"/><circle cx="114" cy="87" r="2.5" fill="#d7dce6"/><path d="M70 74l20-2M110 72l20 2" stroke="#6b7280" stroke-width="3.5" stroke-linecap="round"/><path d="M90 124c8-4 16-4 22 2" stroke="#8a3d22" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M136 138c14-4 24 4 22 16l-6 10h-20l-4-14z" fill="#f0b98a"/><path d="M128 176l6-30 12-10 4 12-8 6 10 4-2 18z" fill="#f8fafc" stroke="#111" stroke-width="2"/><rect x="124" y="174" width="34" height="8" rx="3" fill="#111"/></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">planner</div><div class="job">Solution Planner</div></div>\n          <div class="badges"><span class="badge side">◆ MAKE</span><span class="badge">SONNET</span><span class="badge">×1 · WHOLE RUN</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Chooses cards C1–C4, domain pack and the job list. Capacity arithmetic up front — numbers, not guesses.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Plans only. Never writes the code it planned.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Pick cards</li><li><b>2</b>Size capacity</li><li><b>3</b>List jobs</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 5 ARCHITECT -->\n      <article class="card advise">\n        <div class="art"><span class="count">COUNT <em>×1</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Architect, a precise architect with a blonde bun and glasses on a gold chain holding a blueprint roll, on a blue blueprint grid background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#173d66"/><path d="M0 25h200M0 50h200M0 75h200M0 125h200M0 150h200M0 175h200M25 0v200M50 0v200M75 0v200M125 0v200M150 0v200M175 0v200" stroke="#7cc0ff" stroke-width="1" opacity=".3"/><path d="M12 162h56v30H12z" fill="none" stroke="#bfdbfe" stroke-width="1.5" opacity=".6"/><path d="M24 200c6-34 34-48 76-48s70 14 76 48z" fill="#334155"/><path d="M78 152l22 16 22-16-3 48H81z" fill="#f8fafc"/><rect x="89" y="120" width="22" height="28" rx="7" fill="#e8b08a"/><path d="M64 50h72l-3 58-15 32H82L67 108z" fill="#ffd9b3"/><circle cx="100" cy="36" r="16" fill="#f2c94c"/><path d="M58 66c-4-28 16-44 42-44s46 16 42 44l-10-24c-18 8-40 8-58 0z" fill="#f2c94c"/><path d="M60 64l-4 30 10-16M140 64l4 30-10-16" fill="#eab308"/><ellipse cx="82" cy="92" rx="8" ry="10" fill="#fff"/><ellipse cx="118" cy="92" rx="8" ry="10" fill="#fff"/><circle cx="82" cy="95" r="4" fill="#1e40af"/><circle cx="118" cy="95" r="4" fill="#1e40af"/><rect x="68" y="82" width="28" height="20" rx="4" fill="none" stroke="#dbeafe" stroke-width="2"/><rect x="104" y="82" width="28" height="20" rx="4" fill="none" stroke="#dbeafe" stroke-width="2"/><path d="M96 90h8M68 88l-8-4M132 88l8-4" stroke="#dbeafe" stroke-width="2"/><path d="M60 104c6 10 4 20-2 28M140 104c-6 10-4 20 2 28" stroke="#facc15" stroke-width="1.8" fill="none" stroke-dasharray="3 3"/><circle cx="57" cy="136" r="4" fill="none" stroke="#facc15" stroke-width="1.8"/><circle cx="143" cy="136" r="4" fill="none" stroke="#facc15" stroke-width="1.8"/><path d="M70 76l20-3M110 73l18 3" stroke="#92600a" stroke-width="3.5" stroke-linecap="round"/><path d="M90 122c6 4 14 4 20-1" stroke="#b45a3c" stroke-width="3" fill="none" stroke-linecap="round"/><g transform="rotate(16 158 158)"><rect x="146" y="118" width="24" height="72" rx="10" fill="#dbeafe" stroke="#5ab0ff" stroke-width="2.5"/><path d="M152 134h12M152 146h12M152 158h12" stroke="#5ab0ff" stroke-width="2"/></g></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">architect</div><div class="job">Design Reviewer</div></div>\n          <div class="badges"><span class="badge side">◆ ADVISE</span><span class="badge opus">OPUS · HIGH · G1 ONLY</span><span class="badge">×1 · AT G1</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Deepest design review in the harness — hunts structural flaws before the judge ever sees the plan.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Advises only, never approves. The judge can ignore every word.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Read design</li><li><b>2</b>Find flaws</li><li><b>3</b>Advise judge</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 6 JUDGE -->\n      <article class="card approve">\n        <div class="art"><span class="count">COUNT <em>×1</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Judge, a stern older magistrate with grey hair and a full grey beard in deep purple robes, holding a gavel and a law book, on a purple column background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#2a1545"/><path d="M18 0v200M46 0v200M154 0v200M182 0v200" stroke="#a78bfa" stroke-width="10" opacity=".14"/><path d="M8 22h184" stroke="#c4b5fd" stroke-width="3" opacity=".4"/><path d="M16 200c4-38 36-52 84-52s80 14 84 52z" fill="#3b1470"/><path d="M70 150h60l-10 22H80z" fill="#f8fafc"/><path d="M84 168l16-12 16 12-6 32H90z" fill="#e5e7eb"/><rect x="87" y="112" width="26" height="26" rx="6" fill="#b97a4a"/><path d="M58 44h84l4 58-14 30H68L54 102z" fill="#d99a68"/><path d="M54 58c0-26 20-42 46-42s46 16 46 42l-12-22c-20 7-48 7-68-1z" fill="#d1d5db"/><path d="M56 56l-3 34 10-18M144 56l3 34-10-18" fill="#d1d5db"/><path d="M68 106c4 22 16 36 32 36s28-14 32-36l-10 8c-14 5-30 5-44 0z" fill="#e5e7eb"/><path d="M82 118c10 6 26 6 36 0l-4 14c-8 4-20 4-28 0z" fill="#d1d5db"/><ellipse cx="81" cy="84" rx="7" ry="6" fill="#fff"/><ellipse cx="119" cy="84" rx="7" ry="6" fill="#fff"/><circle cx="81" cy="85" r="3" fill="#1f1633"/><circle cx="119" cy="85" r="3" fill="#1f1633"/><path d="M66 70l24 4M110 74l24-4" stroke="#4b5563" stroke-width="5" stroke-linecap="round"/><path d="M88 108h24" stroke="#5b21b6" stroke-width="2" opacity=".5"/><path d="M90 102h20" stroke="#7c2d12" stroke-width="3.5" stroke-linecap="round"/><g transform="rotate(24 164 138)"><rect x="156" y="112" width="17" height="17" rx="3" fill="#92400e" stroke="#451a03" stroke-width="1.5"/><rect x="162" y="128" width="5" height="28" fill="#b45309"/></g><rect x="8" y="148" width="36" height="46" rx="3" fill="#581c87" stroke="#e9d5ff" stroke-width="2"/><path d="M16 160h20M16 170h20M16 180h14" stroke="#e9d5ff" stroke-width="2"/><text x="26" y="156" text-anchor="middle" font-size="8" font-weight="700" fill="#e9d5ff" font-family="monospace">LAW</text></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">judge</div><div class="job">Gate Judge</div></div>\n          <div class="badges"><span class="badge side">◆ APPROVE</span><span class="badge">SONNET</span><span class="badge">×1 · G1 · G2 · G3</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Approves or rejects, line by line, at every gate. Nothing merges without its verdict.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Judges evidence only — never writes, never fixes what it rejects.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>G1</b>Design</li><li><b>G2</b>Twist</li><li><b>G3</b>Submit</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 10 TWIST-HANDLER -->\n      <article class="card make">\n        <div class="art"><span class="count">COUNT <em>×1</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Twist Handler, a quick improviser with wild two-tone black and cyan hair, winking with an excited grin and a lightning bolt, on a cyan speed-line background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#082f42"/><path d="M0 44l62-18M0 92l80-14M138 30l62-12M120 168l80-16M0 160l54-10" stroke="#38bdf8" stroke-width="3" opacity=".35" stroke-linecap="round"/><path d="M168 12l-16 28h11l-8 24 26-34h-13l10-18z" fill="#facc15" opacity=".85"/><path d="M24 200c6-34 36-48 76-48s70 14 76 48z" fill="#0e7490"/><path d="M74 154l26 18 26-18 6 46H68z" fill="#facc15"/><rect x="88" y="120" width="24" height="28" rx="8" fill="#e8a878"/><ellipse cx="100" cy="92" rx="44" ry="47" fill="#ffc79a"/><path d="M48 86l10-40 12 20 12-34 11 24 15-28 9 24 17-16 7 30-14 14-8-18c-14 5-28 5-42 0l-9 20-13-8z" fill="#111827"/><path d="M48 86l10-40 12 20 8-20 6 14-14 22zM128 46l13-10 7 30-14 14-6-18z" fill="#22d3ee"/><path d="M66 94h30" stroke="#082f3a" stroke-width="5" stroke-linecap="round"/><path d="M70 82l22-4" stroke="#111" stroke-width="4" stroke-linecap="round"/><ellipse cx="118" cy="95" rx="9" ry="11" fill="#fff"/><circle cx="118" cy="98" r="5" fill="#082f3a"/><circle cx="120" cy="95" r="1.8" fill="#fff"/><path d="M106 82l22 3" stroke="#111" stroke-width="4" stroke-linecap="round"/><path d="M84 120c6 8 22 10 30 2l-3 12c-8 4-18 3-24-2z" fill="#7c2d12"/><path d="M92 132c4 3 10 3 14 0" fill="#f472b6"/><path d="M108 14l-13 24h9l-5 20 19-27h-10l7-17z" fill="#facc15" stroke="#ca8a04" stroke-width="1.5"/><circle cx="146" cy="112" r="7" fill="#facc15"/><path d="M148 108l-5 7h4l-3 6 8-8h-4l3-5z" fill="#082f42"/></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">twist-handler</div><div class="job">Twist Handler</div></div>\n          <div class="badges"><span class="badge side">◆ MAKE</span><span class="badge">SONNET</span><span class="badge">×1 · AT G2</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Turns the mid-day twist into a clean delta file — new jobs, changed jobs, killed jobs — fast.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Writes the delta only. Never codes the twist itself.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Read twist</li><li><b>2</b>Diff vs plan</li><li><b>3</b>Write delta</li></ol></div>\n        </div>\n      </article>\n\n      <!-- 11 SCRIBE -->\n      <article class="card record">\n        <div class="art"><span class="count">COUNT <em>×1</em></span>\n          <div class="avatar" role="img" aria-label="Manga avatar of Scribe, a careful secretary with a dark low bun and a gentle smile holding a notebook and ink pen, on a light blue paper background">\n          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#9dbfdd"/><rect x="12" y="16" width="42" height="54" rx="3" fill="#fff" opacity=".55" transform="rotate(-8 33 43)"/><rect x="150" y="10" width="38" height="50" rx="3" fill="#fff" opacity=".45" transform="rotate(9 169 35)"/><path d="M20 26h22M20 36h22M158 22h22M158 32h16" stroke="#5b7fa6" stroke-width="2" opacity=".6" stroke-linecap="round"/><rect x="140" y="140" width="48" height="52" rx="3" fill="#fff" opacity=".5" transform="rotate(6 164 166)"/><path d="M24 200c6-34 36-48 76-48s70 14 76 48z" fill="#57534e"/><path d="M78 154l22 14 22-14-2 46H80z" fill="#fef9e8"/><rect x="89" y="120" width="22" height="28" rx="7" fill="#e8b08a"/><ellipse cx="100" cy="92" rx="43" ry="48" fill="#ffdcbc"/><circle cx="100" cy="32" r="14" fill="#292524"/><path d="M57 70c-4-30 16-50 43-50s47 20 43 50l-9-27c-16 8-36 9-54 3z" fill="#292524"/><path d="M58 68l-3 26 9-14M142 68l3 26-9-14" fill="#292524"/><ellipse cx="83" cy="96" rx="7" ry="10" fill="#fff"/><ellipse cx="117" cy="96" rx="7" ry="10" fill="#fff"/><circle cx="83" cy="99" r="4" fill="#33270f"/><circle cx="117" cy="99" r="4" fill="#33270f"/><path d="M73 84l17-3M111 81l16 3" stroke="#292524" stroke-width="3.5" stroke-linecap="round"/><path d="M90 123c6 5 14 5 20 0" stroke="#b45a3c" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="70" cy="112" r="6" fill="#fda4af" opacity=".7"/><circle cx="130" cy="112" r="6" fill="#fda4af" opacity=".7"/><path d="M136 44l18-24 7 5-18 24z" fill="#1c1917"/><path d="M136 44l4 9 7-4z" fill="#facc15"/><rect x="26" y="148" width="50" height="40" rx="4" fill="#fffbeb" stroke="#92600a" stroke-width="2"/><path d="M36 148v40M44 160h24M44 170h24M44 180h16" stroke="#a8a29e" stroke-width="2" stroke-linecap="round"/></svg>\n          </div>\n        </div>\n        <div class="body">\n          <div><div class="mono">scribe</div><div class="job">Record Keeper · Token Proxy</div></div>\n          <div class="badges"><span class="badge side">◆ RECORD</span><span class="badge haiku">HAIKU</span><span class="badge">×1 · WHOLE RUN</span></div>\n          <div class="section"><h3>⚡ Power</h3><p>Keeps the record: decisions, lessons, token counts. Every run\'s lessons go back into the rules.</p></div>\n          <div class="section weak"><h3>◇ Weakness</h3><p>Never blocks a job. Records and reports — it cannot stop the line.</p></div>\n          <div class="steps"><h3>Steps</h3><ol><li><b>1</b>Log decisions</li><li><b>2</b>Count tokens</li><li><b>3</b>Write lessons</li></ol></div>\n        </div>\n      </article>\n    </div>\n  </section>\n\n  </main>\n\n  <footer>\n    <p><b>How to read a card:</b> side = its job in the fight · model = its brain · count = how many copies run. <b>×1 per job</b> means a fresh copy for every job — 22 jobs, 22 makers.</p>\n    <p>Source of truth: <code>harness-files/02-agents.md §1 and §2</code></p>\n  </footer>\n</div>\n</body>\n</html>\n'

FLOW_HTML = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />\n<meta name="color-scheme" content="dark" />\n<link rel="icon" href="data:," />\n<title>Harness Flow — How the Harness Works</title>\n<link rel="preconnect" href="https://fonts.googleapis.com" />\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@500;600&display=swap" rel="stylesheet" />\n<style>\n  :root{\n    --bg:#080b12;\n    --panel:#111827;\n    --panel2:#0f1626;\n    --line:#1f2a44;\n    --line-soft:#182238;\n    --text:#f1f5f9;\n    --text2:#cbd5e1;\n    --muted:#94a3b8;\n    --faint:#64748b;\n    --blue:#3b82f6;\n    --blue-bright:#60a5fa;\n    --blue-bg:rgba(59,130,246,.12);\n    --blue-border:rgba(96,165,250,.35);\n    --red:#f43f5e;\n    --red-bright:#fb7185;\n    --red-bg:rgba(244,63,94,.10);\n    --red-border:rgba(251,113,133,.35);\n    --amber:#f59e0b;\n    --amber-bright:#fbbf24;\n    --amber-bg:rgba(245,158,11,.10);\n    --green:#34d399;\n    --mono:\'JetBrains Mono\', ui-monospace, monospace;\n  }\n  *{box-sizing:border-box}\n  html{scroll-behavior:smooth}\n  body{\n    margin:0;\n    background:\n      radial-gradient(900px 480px at 15% -80px, rgba(59,130,246,.14), transparent 60%),\n      radial-gradient(900px 480px at 90% 30%, rgba(244,63,94,.07), transparent 60%),\n      var(--bg);\n    color:var(--text);\n    font-family:\'Inter\', system-ui, -apple-system, sans-serif;\n    font-size:16px;\n    line-height:1.55;\n    -webkit-font-smoothing:antialiased;\n  }\n  .wrap{max-width:1060px;margin:0 auto;padding:0 20px 56px}\n\n  /* ---------- Header ---------- */\n  header{padding:44px 0 8px}\n  .kicker{\n    display:inline-flex;align-items:center;gap:8px;\n    font-size:12px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;\n    color:var(--blue-bright);\n    border:1px solid var(--blue-border);background:var(--blue-bg);\n    padding:7px 12px;border-radius:999px;\n  }\n  .kicker::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--blue-bright)}\n  h1{\n    margin:18px 0 6px;\n    font-size:clamp(40px,7vw,64px);\n    font-weight:900;letter-spacing:-.03em;line-height:1.05;\n  }\n  .subtitle{margin:0;font-size:clamp(17px,2.6vw,21px);color:var(--text2);font-weight:500}\n  .subtitle strong{color:var(--text);font-weight:800}\n  .subtitle .dot{color:var(--faint);margin:0 6px}\n\n  .team-link{\n    display:inline-flex;align-items:center;gap:10px;margin-top:20px;\n    font-size:16px;font-weight:700;color:var(--text);text-decoration:none;\n    background:var(--panel);border:1px solid var(--blue-border);border-radius:14px;\n    padding:13px 18px;\n  }\n  .team-link:hover{border-color:var(--blue-bright);background:var(--blue-bg)}\n  .team-link .arrow{color:var(--blue-bright);font-weight:900}\n  .team-link small{display:block;font-size:13px;font-weight:500;color:var(--muted)}\n\n  .hint{margin:16px 2px 0;font-size:14.5px;color:var(--muted)}\n  .hint strong{color:var(--amber-bright)}\n\n  /* ---------- Swimlanes ---------- */\n  .lanes{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:22px}\n  .lane{border-radius:14px;padding:16px 18px;border:1px solid}\n  .lane.def{background:linear-gradient(180deg, rgba(59,130,246,.14), rgba(59,130,246,.05));border-color:var(--blue-border)}\n  .lane.atk{background:linear-gradient(180deg, rgba(244,63,94,.13), rgba(244,63,94,.05));border-color:var(--red-border)}\n  .lane h2{margin:0;font-size:15px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;display:flex;align-items:center;gap:9px}\n  .lane.def h2{color:var(--blue-bright)}\n  .lane.atk h2{color:var(--red-bright)}\n  .lane p{margin:6px 0 10px;font-size:14px;color:var(--text2);line-height:1.5}\n  .lane .names{font-family:var(--mono);font-size:12px;color:var(--muted);line-height:1.7;word-break:break-word}\n  .lane .names a{color:var(--muted);text-decoration:none;border-bottom:1px dotted var(--faint)}\n  .lane .names a:hover{color:var(--text)}\n\n  .legend{display:flex;flex-wrap:wrap;gap:8px 18px;margin:18px 2px 0;font-size:13px;color:var(--muted);font-weight:500}\n  .legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:7px;vertical-align:-1px}\n  .legend .dmd{width:10px;height:10px;border-radius:2px;transform:rotate(45deg);background:var(--amber)}\n\n  /* ---------- Timeline ---------- */\n  .tl{position:relative;margin-top:38px}\n  .tl::before{\n    content:"";position:absolute;top:26px;bottom:26px;left:23px;width:2px;\n    background:linear-gradient(180deg, var(--blue) 0%, #334155 18%, #334155 82%, var(--amber) 100%);\n    opacity:.55;\n  }\n  .row{display:grid;grid-template-columns:48px 1fr;gap:0 14px;position:relative;margin-bottom:14px;align-items:start}\n  .node-dot{\n    justify-self:center;\n    width:46px;height:46px;border-radius:50%;\n    background:var(--panel);border:2px solid var(--blue);\n    display:flex;align-items:center;justify-content:center;\n    font-weight:800;font-size:15px;color:var(--text);\n    position:relative;z-index:1;\n  }\n  .row.pre .node-dot{border-color:#475569;color:var(--muted)}\n  .row.twist .node-dot{border-color:var(--amber);color:var(--amber-bright)}\n\n  /* ---------- Step cards (static) & accordion cards (clickable) ---------- */\n  .card{\n    background:var(--panel);border:1px solid var(--line);border-radius:16px;\n    min-width:0;\n  }\n  details.card{overflow:hidden}\n  article.card{padding:17px 20px 15px}\n  .row.twist .card{border-color:rgba(245,158,11,.45);background:linear-gradient(180deg, rgba(245,158,11,.06), var(--panel) 55%)}\n  details.card summary{\n    list-style:none;cursor:pointer;\n    padding:17px 20px 15px;\n    display:flex;align-items:center;gap:12px;\n  }\n  details.card summary::-webkit-details-marker{display:none}\n  details.card summary:focus-visible{outline:2px solid var(--blue-bright);outline-offset:-2px;border-radius:16px}\n  .card h3{margin:0;font-size:20px;font-weight:800;letter-spacing:-.015em;line-height:1.3;flex:1;min-width:0}\n  .card h3 .ask{display:block;font-size:15.5px;font-weight:500;color:var(--text2);letter-spacing:0;margin-top:2px}\n  .tag{font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;padding:3px 9px;border-radius:999px;white-space:nowrap;flex:none}\n  .tag.loop{color:var(--blue-bright);background:var(--blue-bg);border:1px solid var(--blue-border)}\n  .tag.branch{color:var(--amber-bright);background:var(--amber-bg);border:1px solid rgba(245,158,11,.35)}\n  .tag.check{color:var(--red-bright);background:var(--red-bg);border:1px solid var(--red-border)}\n  .chev{\n    flex:none;width:30px;height:30px;border-radius:50%;\n    border:1px solid var(--line);background:var(--panel2);\n    display:flex;align-items:center;justify-content:center;\n    color:var(--muted);font-size:15px;font-weight:800;\n    transition:transform .18s ease;\n  }\n  details[open ] .chev{transform:rotate(180deg);color:var(--amber-bright);border-color:rgba(245,158,11,.4)}\n  .detail{padding:2px 20px 17px;border-top:1px dashed var(--line);margin:0 0 0}\n  .d-row{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;margin-top:12px}\n  .lbl{font-size:11px;font-weight:800;letter-spacing:.12em;color:var(--faint);padding-top:6px;flex:none;width:64px}\n  .detail .why{margin:13px 0 0;font-size:14.5px;color:var(--text2);line-height:1.55}\n  .detail .why strong{color:var(--amber-bright);font-weight:700}\n\n  .card-top{display:flex;align-items:flex-start;gap:12px}\n  .card-top h3{flex:1;min-width:0}\n  .agents{display:flex;flex-wrap:wrap;gap:6px}\n  a.chip{\n    display:inline-flex;align-items:center;gap:6px;\n    font-size:13px;font-weight:600;padding:5px 11px;border-radius:999px;border:1px solid;\n    line-height:1.3;text-decoration:none;\n  }\n  a.chip::before{content:"";width:7px;height:7px;border-radius:50%;flex:none}\n  a.chip.def{color:#bfdbfe;background:var(--blue-bg);border-color:var(--blue-border)}\n  a.chip.def::before{background:var(--blue-bright)}\n  a.chip.atk{color:#fecdd3;background:var(--red-bg);border-color:var(--red-border)}\n  a.chip.atk::before{background:var(--red-bright)}\n  a.chip:hover{filter:brightness(1.25)}\n  a.chip small{font-weight:500;color:var(--muted);font-size:12px}\n  .chip-static{\n    display:inline-flex;align-items:center;gap:6px;\n    font-size:13px;font-weight:600;padding:5px 11px;border-radius:999px;border:1px solid;\n    line-height:1.3;color:#e2e8f0;background:rgba(148,163,184,.12);border-color:rgba(148,163,184,.35);\n  }\n  .chip-static::before{content:"";width:7px;height:7px;border-radius:50%;background:#94a3b8;flex:none}\n  .chip-static small{font-weight:500;color:var(--muted);font-size:12px}\n  .chip-static code{font-family:var(--mono);font-size:12px}\n\n  .out{display:flex;gap:6px;align-items:center;flex-wrap:wrap}\n  .out code{\n    font-family:var(--mono);font-size:13px;font-weight:500;color:#a5f3c9;\n    background:rgba(52,211,153,.07);border:1px solid rgba(52,211,153,.22);\n    padding:3px 8px;border-radius:7px;word-break:break-word;\n  }\n  .out .plain{font-size:13.5px;color:var(--text2)}\n\n  /* Start / end ovals */\n  .oval-row{display:grid;grid-template-columns:48px 1fr;gap:0 14px;align-items:center;margin-bottom:14px;position:relative}\n  .oval{\n    justify-self:start;\n    border-radius:999px;padding:11px 22px;\n    font-weight:800;font-size:14px;letter-spacing:.08em;text-transform:uppercase;\n    display:inline-flex;align-items:center;gap:10px;\n  }\n  .oval.start{background:rgba(59,130,246,.14);border:2px solid var(--blue);color:#bfdbfe}\n  .oval.end{background:rgba(245,158,11,.12);border:2px solid var(--amber);color:#fde68a}\n  .oval small{font-weight:600;letter-spacing:0;text-transform:none;font-size:13px;opacity:.85}\n  .oval-dot{justify-self:center;width:14px;height:14px;border-radius:50%;background:var(--blue);position:relative;z-index:1}\n  .oval-row.end .oval-dot{background:var(--amber)}\n\n  /* ---------- Gates: big clickable diamonds ---------- */\n  .gate-row{display:grid;grid-template-columns:64px 1fr;gap:0 14px;align-items:start;margin:6px 0 20px;position:relative}\n  .gate-diamond{\n    justify-self:center;position:relative;z-index:1;\n    width:60px;height:60px;transform:rotate(45deg);\n    background:#1c1503;border:2px solid var(--amber);border-radius:12px;\n    display:flex;align-items:center;justify-content:center;flex:none;\n  }\n  .gate-diamond span{transform:rotate(-45deg);font-weight:900;font-size:17px;color:var(--amber-bright)}\n  details.gate{\n    border:1px solid rgba(245,158,11,.45);border-radius:16px;\n    background:linear-gradient(90deg, rgba(245,158,11,.12), rgba(245,158,11,.03));\n    min-width:0;overflow:hidden;\n  }\n  details.gate summary{\n    list-style:none;cursor:pointer;\n    padding:16px 20px 14px;\n    display:flex;align-items:center;gap:12px;\n  }\n  details.gate summary::-webkit-details-marker{display:none}\n  details.gate summary:focus-visible{outline:2px solid var(--amber-bright);outline-offset:-2px;border-radius:16px}\n  .gate h3{margin:0;font-size:21px;font-weight:800;color:var(--amber-bright);line-height:1.3;flex:1;min-width:0}\n  .gate h3 .ask{display:block;font-size:16px;font-weight:600;color:var(--text);margin-top:2px}\n  .gate .detail{border-top-color:rgba(245,158,11,.3)}\n  .gate .detail p{margin:12px 0 0;font-size:14.5px;color:var(--text2);line-height:1.6}\n  .gate .detail p strong{color:var(--text)}\n  .gate .detail .fail{color:#fecdd3}\n  .gate .detail .fail strong{color:var(--red-bright)}\n\n  /* ---------- Rule cards ---------- */\n  .rules{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:34px}\n  .rule{border-radius:16px;padding:18px 20px;border:1px solid var(--line);background:var(--panel)}\n  .rule h2{margin:0 0 8px;font-size:16px;font-weight:800;display:flex;gap:9px;align-items:center}\n  .rule p{margin:0;font-size:14px;color:var(--text2);line-height:1.6}\n  .rule p strong{color:var(--text)}\n  .rule.amber{border-color:rgba(245,158,11,.4)}\n  .rule.amber h2{color:var(--amber-bright)}\n  .rule.red{border-color:var(--red-border)}\n  .rule.red h2{color:var(--red-bright)}\n\n  footer{\n    margin-top:36px;padding-top:20px;border-top:1px solid var(--line-soft);\n    display:flex;flex-wrap:wrap;gap:6px 16px;justify-content:space-between;\n    font-size:13px;color:var(--faint);\n  }\n  footer code{font-family:var(--mono);color:var(--muted);font-size:12.5px}\n  footer a{color:var(--muted)}\n\n  /* ---------- Mobile ---------- */\n  @media (max-width:680px){\n    .wrap{padding:0 14px 44px}\n    header{padding-top:30px}\n    .lanes,.rules{grid-template-columns:1fr}\n    .tl::before{left:23px}\n    .row,.oval-row{grid-template-columns:48px 1fr;gap:0 10px}\n    .gate-row{grid-template-columns:56px 1fr;gap:0 10px}\n    .gate-diamond{width:52px;height:52px}\n    .gate-diamond span{font-size:15px}\n    .node-dot{width:46px;height:46px}\n    details.card summary,details.gate summary{padding:15px 16px 13px}\n    .detail{padding:2px 16px 15px}\n    .card h3{font-size:18.5px}\n    .gate h3{font-size:19px}\n    .oval{padding:10px 18px}\n    article.card{padding:15px 16px 14px}\n    .lbl{width:100%;padding-top:0}\n  }\n  @media (prefers-reduced-motion: reduce){\n    html{scroll-behavior:auto}\n    .chev{transition:none}\n  }\n</style>\n</head>\n<body>\n<div class="wrap">\n\n  <header>\n    <span class="kicker">Felix-Harness</span>\n    <h1>How the Harness Works</h1>\n    <p class="subtitle"><strong>9 steps</strong><span class="dot">·</span><strong>3 gates</strong><span class="dot">·</span>one team builds it, one team tries to break it</p>\n\n    <a class="team-link" href="agents.html" target="_blank" rel="noopener">\n      <span>Meet the team — 11 agents, 2 factions<small>See who does each job on the Agents Roster page</small></span>\n      <span class="arrow">→</span>\n    </a>\n\n    <p class="hint">Every step is just one short line. Tap any step — or any gate — and it opens up: <strong>who does it, what comes out, and why</strong>.</p>\n\n    <div class="lanes">\n      <section class="lane def" aria-label="Defense lane">\n        <h2>⬢ Defense — Build &amp; Shield</h2>\n        <p>They plan it, build it, check it and guard it.</p>\n        <div class="names"><a href="agents.html" target="_blank" rel="noopener">orchestrator</a> · <a href="agents.html" target="_blank" rel="noopener">reader</a> · <a href="agents.html" target="_blank" rel="noopener">planner</a> · <a href="agents.html" target="_blank" rel="noopener">architect</a> · <a href="agents.html" target="_blank" rel="noopener">maker</a> · <a href="agents.html" target="_blank" rel="noopener">twist-handler</a> · <a href="agents.html" target="_blank" rel="noopener">judge</a> · <a href="agents.html" target="_blank" rel="noopener">scribe</a></div>\n      </section>\n      <section class="lane atk" aria-label="Attack lane">\n        <h2>⬢ Attack — Break It First</h2>\n        <p>They try to break everything. If it survives them, it is good.</p>\n        <div class="names"><a href="agents.html" target="_blank" rel="noopener">test-breaker</a> · <a href="agents.html" target="_blank" rel="noopener">security-breaker</a> · <a href="agents.html" target="_blank" rel="noopener">doc-reviewer</a></div>\n      </section>\n    </div>\n\n    <div class="legend">\n      <span><i style="background:var(--blue-bright)"></i>Defense agent</span>\n      <span><i style="background:var(--red-bright)"></i>Attack agent</span>\n      <span><i style="background:#94a3b8"></i>Human</span>\n      <span><i class="dmd"></i>Gate — the judge decides</span>\n      <span><i style="background:var(--green)"></i>What comes out</span>\n    </div>\n  </header>\n\n  <!-- Timeline -->\n  <main class="tl">\n\n    <!-- START -->\n    <div class="oval-row">\n      <div class="oval-dot"></div>\n      <div class="oval start">● Start <small>let\'s build something</small></div>\n    </div>\n\n    <!-- 0 -->\n    <div class="row pre">\n      <div class="node-dot">0</div>\n      <details class="card">\n        <summary><h3>Check everything works<span class="ask">Are all the tools ready?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n        <div class="d-row"><span class="lbl">WHO</span><span class="chip-static">human <small>runs <code>/preflight</code></small></span></div>\n        <div class="d-row"><span class="lbl">OUT</span><div class="out"><span class="plain">Start usage + the</span><code>/autocompact</code><span class="plain">setting, written down</span></div></div>\n        </div>\n      </details>\n    </div>\n\n    <!-- 1 -->\n    <div class="row">\n      <div class="node-dot">1</div>\n      <details class="card">\n        <summary><h3>Read the spec<span class="ask">What do we have to build?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n        <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">reader</a></div></div>\n        <div class="d-row"><span class="lbl">OUT</span><div class="out"><code>work/requirements.md</code><span class="plain">— every must-do (R), every guess (A), and the hints in the spec</span></div></div>\n        </div>\n      </details>\n    </div>\n\n    <!-- 1b -->\n    <div class="row">\n      <div class="node-dot">1b</div>\n      <details class="card">\n        <summary><h3>Count the work<span class="ask">How much can we really finish?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n        <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">planner</a><span class="chip-static">human <small>answers max 3 questions</small></span></div></div>\n        <div class="d-row"><span class="lbl">OUT</span><div class="out"><code>docs/CAPACITY.md</code><span class="plain">§1–3 — what fits, and what does not</span></div></div>\n        </div>\n      </details>\n    </div>\n\n    <!-- 2 -->\n    <div class="row">\n      <div class="node-dot">2</div>\n      <details class="card">\n        <summary><h3>Make the plan<span class="ask">What are the jobs, one by one?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n        <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">planner</a></div></div>\n        <div class="d-row"><span class="lbl">OUT</span><div class="out"><code>work/plan.md</code><code>work/domain/</code></div></div>\n        </div>\n      </details>\n    </div>\n\n    <!-- 3 -->\n    <div class="row">\n      <div class="node-dot">3</div>\n      <details class="card">\n        <summary><h3>Draw the design<span class="ask">How do all the pieces fit together?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n        <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">planner</a><a class="chip def" href="agents.html" target="_blank" rel="noopener">architect <small>one look, then done</small></a></div></div>\n        <div class="d-row"><span class="lbl">OUT</span><div class="out"><code>work/reviews/arch-review-G1.md</code><code>docs/CONTRACT.md</code><code>docs/DECISIONS.md</code></div></div>\n        </div>\n      </details>\n    </div>\n\n    <!-- G1 -->\n    <div class="gate-row">\n      <div class="gate-diamond"><span>G1</span></div>\n      <details class="gate">\n        <summary><h3>Gate G1<span class="ask">Is the plan good?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n          <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">judge</a></div></div>\n          <p><strong>The judge checks:</strong> does the design cover everything the spec asked for? Do the pieces fit? Is anything missing or too big?</p>\n          <p class="fail"><strong>If it fails:</strong> go back and fix the design. A gate is never skipped, and never waved through.</p>\n        </div>\n      </details>\n    </div>\n\n    <!-- 4 -->\n    <div class="row">\n      <div class="node-dot">4</div>\n      <details class="card">\n        <summary><h3>Build the skeleton<span class="ask">Does the empty shell start and run?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n        <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">maker</a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">test-breaker <small>tests it on a fresh copy</small></a></div></div>\n        <div class="d-row"><span class="lbl">OUT</span><div class="out"><span class="plain">The app starts with Docker Compose and</span><code>/health</code><span class="plain">says OK</span></div></div>\n        </div>\n      </details>\n    </div>\n\n    <!-- 5 -->\n    <div class="row">\n      <div class="node-dot">5</div>\n      <details class="card">\n        <summary><h3>Build it, job by job<span class="ask">One job at a time — then try to break it</span></h3><span class="tag loop">↻ Loop</span><span class="chev">▾</span></summary>\n        <div class="detail">\n          <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">maker</a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">test-breaker</a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">security-breaker</a><span class="chip-static">bigger jobs get more breakers <small>T1 / T2 / T3</small></span></div></div>\n          <div class="d-row"><span class="lbl">OUT</span><div class="out"><span class="plain">One branch and one clean commit per job on</span><code>main</code></div></div>\n          <p class="why"><strong>Why:</strong> every job must survive an attack before the next job starts.</p>\n        </div>\n      </details>\n    </div>\n\n    <!-- 6 -->\n    <div class="row twist">\n      <div class="node-dot">6</div>\n      <details class="card">\n        <summary><h3>A surprise change arrives<span class="ask">The plan changes — handle just the change</span></h3><span class="tag branch">⑂ Branch</span><span class="chev">▾</span></summary>\n        <div class="detail">\n          <div class="d-row"><span class="lbl">WHO</span><div class="agents"><span class="chip-static">human <small>runs <code>/twist</code></small></span><a class="chip def" href="agents.html" target="_blank" rel="noopener">twist-handler</a><a class="chip def" href="agents.html" target="_blank" rel="noopener">planner</a><a class="chip def" href="agents.html" target="_blank" rel="noopener">maker</a><a class="chip def" href="agents.html" target="_blank" rel="noopener">architect <small>checks the change only</small></a><a class="chip def" href="agents.html" target="_blank" rel="noopener">judge <small>checks the change only</small></a></div></div>\n          <div class="d-row"><span class="lbl">OUT</span><div class="out"><code>docs/TWIST-LOG.md</code><code>work/reviews/arch-review-G2.md</code></div></div>\n          <p class="why"><strong>Why:</strong> plans change. We fix only the part that changed — we do not start over.</p>\n        </div>\n      </details>\n    </div>\n\n    <!-- G2 -->\n    <div class="gate-row">\n      <div class="gate-diamond"><span>G2</span></div>\n      <details class="gate">\n        <summary><h3>Gate G2<span class="ask">Is the twist handled?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n          <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">judge</a></div></div>\n          <p><strong>The judge checks:</strong> only the change — is the twist fully handled, and does it break anything that already worked?</p>\n          <p class="fail"><strong>If it fails:</strong> go back and fix the change. A gate is never skipped, and never waved through.</p>\n        </div>\n      </details>\n    </div>\n\n    <!-- 7 -->\n    <div class="row">\n      <div class="node-dot">7</div>\n      <details class="card">\n        <summary><h3>Try to break everything<span class="ask">Attack the whole thing, all at once</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n        <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">maker <small>fixes what breaks</small></a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">test-breaker</a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">security-breaker</a><span class="chip-static">the full test set <small>runs at most twice</small></span></div></div>\n        <div class="d-row"><span class="lbl">OUT</span><div class="out"><code>breaker-tests/</code><span class="plain">— all green, nothing broken</span></div></div>\n        </div>\n      </details>\n    </div>\n\n    <!-- 8 -->\n    <div class="row">\n      <div class="node-dot">8</div>\n      <details class="card">\n        <summary><h3>Write it all down<span class="ask">Can anyone understand what we built?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n          <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">maker</a><a class="chip def" href="agents.html" target="_blank" rel="noopener">scribe</a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">doc-reviewer</a></div></div>\n          <div class="d-row"><span class="lbl">OUT</span><div class="out"><code>README</code><code>ADRs</code><code>HARNESS</code><code>METRICS</code><code>TIMELINE</code></div></div>\n          <p class="why"><strong>Why:</strong> round 1 writes just the skeleton of the docs. Round 2 finishes them after the code stops changing — so the words match the final thing.</p>\n        </div>\n      </details>\n    </div>\n\n    <!-- 9 -->\n    <div class="row">\n      <div class="node-dot">9</div>\n      <details class="card">\n        <summary><h3>The last check<span class="ask">Look only — no more fixing here</span></h3><span class="tag check">Check only</span><span class="chev">▾</span></summary>\n        <div class="detail">\n        <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">orchestrator <small>runs the pre-G3 checklist</small></a><a class="chip def" href="agents.html" target="_blank" rel="noopener">judge</a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">test-breaker</a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">security-breaker</a><a class="chip atk" href="agents.html" target="_blank" rel="noopener">doc-reviewer</a></div></div>\n        <div class="d-row"><span class="lbl">OUT</span><div class="out"><span class="plain">The finished work, tagged and ready for Gate G3</span></div></div>\n        </div>\n      </details>\n    </div>\n\n    <!-- G3 -->\n    <div class="gate-row">\n      <div class="gate-diamond"><span>G3</span></div>\n      <details class="gate">\n        <summary><h3>Gate G3<span class="ask">Is it ready to ship?</span></h3><span class="chev">▾</span></summary>\n        <div class="detail">\n          <div class="d-row"><span class="lbl">WHO</span><div class="agents"><a class="chip def" href="agents.html" target="_blank" rel="noopener">judge</a></div></div>\n          <p><strong>The judge checks:</strong> did all 3 breakers pass? Does it run clean on a fresh machine? Is everything on the checklist done?</p>\n          <p class="fail"><strong>If it fails:</strong> go back and fix it. A gate is never skipped, and never waved through.</p>\n        </div>\n      </details>\n    </div>\n\n    <!-- END -->\n    <div class="oval-row end">\n      <div class="oval-dot"></div>\n      <div class="oval end">■ End <small>done — it ships</small></div>\n    </div>\n\n  </main>\n\n  <!-- Rules -->\n  <div class="rules">\n    <section class="rule amber">\n      <h2>⑂ The twist, in short</h2>\n      <p>A surprise change can arrive at any point. It goes on its <strong>own little branch</strong>: the <strong>twist-handler</strong> turns it into a small change, the <strong>planner + maker</strong> build it, and the <strong>architect + judge</strong> check just that change at <strong>Gate G2</strong>. Nothing else restarts.</p>\n    </section>\n    <section class="rule red">\n      <h2>✂ Too much work? Cut the small stuff</h2>\n      <p>If there is more work than the team can finish, drop the <strong>lowest-ranked must-do (R)</strong> first — cut <strong>T3</strong> jobs, then <strong>T2</strong> jobs. But <strong>never</strong> cut the safety or rule-keeping work of something already built.</p>\n    </section>\n  </div>\n\n  <footer>\n    <span>Felix-Harness · How the harness works</span>\n    <span>Source of truth: <code>harness-files/03-lifecycle.md</code> · <a href="agents.html" target="_blank" rel="noopener">Agents Roster</a></span>\n  </footer>\n\n</div>\n</body>\n</html>\n'


def main() -> int:
    page, md, n = build()
    if "--check" in sys.argv[1:]:
        src = Path(__file__).read_text(encoding="utf-8")
        mods = re.findall(r"^\s*(?:import|from)\s+([\w.]+)", src, re.M)
        net = any(m.split(".")[0] in ("socket", "urllib", "http", "requests", "ssl") for m in mods)
        bad = [k for k, v in n.items() if v == 0] + (["network import"] if net else [])
        bad += ["refresh tag"] if "http-equiv" in page else []
        bad += ["no G1/G2/G3 in flow"] if not all(f">G{i}<" in page for i in (1, 2, 3)) else []
        bad += ["no mermaid"] if "```mermaid" not in md else []
        bad += ["agents page missing"] if "The Team" not in AGENTS_HTML else []
        bad += ["flow page missing"] if "flow" not in FLOW_HTML.lower() else []
        bad += ["absolute agents link in flow page"] if "felix-le.github.io" in FLOW_HTML else []
        bad += ["no Google Fonts fallback"] if "system-ui" not in AGENTS_HTML and "sans-serif" not in AGENTS_HTML else []
        if bad:
            print(f"FAIL make-harness-page.py --check: {bad}")
            return 1
        print(f"PASS make-harness-page.py --check (agents={n['agents']}, commands={n['commands']}, steps={n['steps']}, "
              f"tiers={n['tiers']}, cards={n['cards']}, html {len(page)} bytes, md {len(md)} bytes, static, zero network)")
        return 0
    (ROOT / "harness.html").write_text(page, encoding="utf-8")
    (ROOT / "docs").mkdir(exist_ok=True)
    (ROOT / "docs" / "HARNESS-OVERVIEW.md").write_text(md, encoding="utf-8")
    (ROOT / "docs" / "agents.html").write_text(AGENTS_HTML, encoding="utf-8")
    (ROOT / "docs" / "flow.html").write_text(FLOW_HTML, encoding="utf-8")
    print("harness.html + docs/HARNESS-OVERVIEW.md + docs/agents.html + docs/flow.html written")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

## `tools/make-ending.py`

```python
#!/usr/bin/env python3
"""Generate static ending.html from run artifacts. Std-lib only, zero network."""
from __future__ import annotations

import html
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


def link_src(path: str, line: int = 1, label: str | None = None) -> str:
    txt = html.escape(label or f"{path}:{line}")
    href = html.escape(f"{path}#L{line}")
    return f'<a href="{href}">{txt}</a>'


def read_table_rows(path: Path, rel: str) -> list[tuple[int, list[str]]]:
    if not path.exists():
        return []
    rows = []
    for i, ln in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), start=1):
        if ln.startswith("|") and not ln.startswith("|---"):
            cells = [c.strip() for c in ln.strip().strip("|").split("|")]
            rows.append((i, cells))
    return rows


def git_commits(root: Path) -> list[str]:
    r = subprocess.run(
        ["git", "-C", str(root), "log", "--oneline", "-n", "20"],
        capture_output=True, text=True, check=False,
    )
    return [ln for ln in r.stdout.splitlines() if ln.strip()] if r.returncode == 0 else []


def field(rows: list[tuple[int, list[str]]], name: str) -> str:
    """Value cell of the first row whose first cell equals name (STATUS/METRICS tables)."""
    for _ln, cells in rows:
        if cells and cells[0].strip().lower() == name.lower() and len(cells) > 1:
            return cells[1].strip()
    return ""


def git_one(root: Path, *args: str) -> str:
    r = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=False)
    return r.stdout.strip() if r.returncode == 0 else ""


def g3_verdict(gate_text: str) -> str:
    """Read only the single machine line `Verdict: SUBMIT|NO-SUBMIT` (judge template). Body lines never count."""
    found = re.findall(r"(?m)^Verdict:\s*(SUBMIT|NO-SUBMIT)\s*$", gate_text)
    if len(found) == 1:
        return "G3 " + found[0]
    return "G3 verdict line missing" if not found else "G3 verdict ambiguous"


def et_time(iso: str) -> str:
    """git %cI → 'HH:MM ET' (America/Toronto). Unparseable → the raw value."""
    try:
        return datetime.fromisoformat(iso).astimezone(ZoneInfo("America/Toronto")).strftime("%H:%M ET")
    except (ValueError, TypeError):
        return iso


def banner(root: Path, status_rows, usage_rows) -> str:
    """ALL DONE completion banner (first block). Every value from its source file; missing = stated."""
    gate_file = root / "work" / "gates" / "gate-G3.md"
    if gate_file.exists():
        verdict = g3_verdict(gate_file.read_text(encoding="utf-8", errors="replace"))
    else:
        verdict = field(status_rows, "Gate") or "run ended (no G3 record)"
    iso = git_one(root, "log", "-1", "--format=%cI")
    when = et_time(iso) if iso else "unknown (no git log)"
    tag = "tag submission" if git_one(root, "tag", "-l", "submission") else "no submission tag"
    jobs = field(usage_rows, "Jobs (T1 / T2 / T3)") or field(usage_rows, "Jobs") or "see Metrics below"
    checks = read_table_rows(root / "work" / "checks.md", "work/checks.md")
    tests = "see Metrics below"
    for _ln, cells in reversed(checks):
        if cells and "full suite" in cells[0].lower() and len(cells) > 3:
            tests = cells[3]
            break
    return (
        f'<div class="card" style="border-color:{"#3fb950" if verdict == "G3 SUBMIT" else "#f85149"}">'
        '<h1 style="margin:0">ALL DONE</h1>'
        f'<p style="font-size:18px;margin:.5rem 0 0"><strong>{html.escape(verdict)}</strong> · '
        f'<span title="{html.escape(iso)}">{html.escape(when)}</span> · {html.escape(tag)} · jobs: {html.escape(jobs)} · '
        f'tests (last full suite, pass/fail/skipped): {html.escape(tests)}</p>'
        f'<p class="muted">Sources: {link_src("work/gates/gate-G3.md", 1, "work/gates/gate-G3.md")} · '
        f'{link_src("work/STATUS.md", 1, "work/STATUS.md")} · {link_src("docs/METRICS.md", 1, "docs/METRICS.md")} · '
        f'{link_src("work/checks.md", 1, "work/checks.md")} · git log</p></div>'
    )


def build_html(root: Path) -> str:
    status_rows = read_table_rows(root / "work" / "STATUS.md", "work/STATUS.md")
    usage_rows = read_table_rows(root / "docs" / "METRICS.md", "docs/METRICS.md")
    timeline_rows = read_table_rows(root / "docs" / "TIMELINE.md", "docs/TIMELINE.md")
    twist_file = root / "docs" / "TWIST-LOG.md"
    twist_text = twist_file.read_text(encoding="utf-8", errors="replace") if twist_file.exists() else "(none)"
    log_files = sorted((root / "work" / "logs").glob("*.md")) if (root / "work" / "logs").exists() else []
    commits = git_commits(root)

    def render_rows(rel: str, rows: list[tuple[int, list[str]]]) -> str:
        if not rows:
            return "<p><em>No rows recorded.</em></p>"
        body = "\n".join(
            "<tr>" + f"<td>{link_src(rel, ln, str(ln))}</td>"
            + "".join(f"<td>{html.escape(c)}</td>" for c in cells) + "</tr>"
            for ln, cells in rows
        )
        return f"<table><tbody>{body}</tbody></table>"

    log_links = " ".join(
        link_src(p.relative_to(root).as_posix(), 1, p.name) for p in log_files
    ) or "<em>none</em>"
    commit_items = "".join(f"<li><code>{html.escape(c)}</code></li>" for c in commits) or "<li><em>no git log</em></li>"

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hackathon Run — Ending</title>
<style>
body{{font-family:system-ui,sans-serif;background:#0b0f14;color:#e6edf3;max-width:920px;margin:2rem auto;padding:0 1rem;line-height:1.6;font-size:16px}}
a{{color:#58a6ff}}
.card{{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:1rem 1.25rem;margin:1rem 0}}
.muted{{color:#9da7b1;font-size:14px}}
.label{{color:#9da7b1;font-size:13px;text-transform:uppercase;letter-spacing:.04em}}
table{{border-collapse:collapse;width:100%;margin:1rem 0}}
th,td{{border:1px solid #30363d;padding:6px 8px;text-align:left;font-size:14px}}
th{{background:#0d1117}}
pre,code{{background:#0d1117;color:#e6edf3}}
pre{{padding:10px;overflow:auto;border:1px solid #30363d;border-radius:6px}}
</style>
</head>
<body>
{banner(root, status_rows, usage_rows)}
<div class="card">
<h1>Run Summary (Ending)</h1>
<p><strong>Logs:</strong> {log_links} · <strong>Usage log:</strong> {link_src('work/usage-log.md', 1, 'work/usage-log.md')}</p>
</div>
<div class="card">
<h2>Status ({link_src('work/STATUS.md', 1, 'work/STATUS.md')})</h2>
{render_rows('work/STATUS.md', status_rows)}
</div>
<div class="card">
<h2>Metrics &amp; Usage ({link_src('docs/METRICS.md', 1, 'docs/METRICS.md')})</h2>
{render_rows('docs/METRICS.md', usage_rows)}
</div>
<div class="card">
<h2>Timeline ({link_src('docs/TIMELINE.md', 1, 'docs/TIMELINE.md')})</h2>
{render_rows('docs/TIMELINE.md', timeline_rows)}
</div>
<div class="card">
<h2>Twist Log ({link_src('docs/TWIST-LOG.md', 1, 'docs/TWIST-LOG.md')})</h2>
<pre>{html.escape(twist_text[:4000] + ("\n... [truncated: showing first 4000 of " + str(len(twist_text)) + " chars; full text in docs/TWIST-LOG.md]" if len(twist_text) > 4000 else ""))}</pre>
</div>
<div class="card">
<h2>Recent Commits</h2>
<ul>{commit_items}</ul>
</div>
</body>
</html>
"""


def main() -> int:
    args = sys.argv[1:]
    check = "--check" in args
    root = Path(next((a for a in args if not a.startswith("-")), ".")).resolve()
    out_html = build_html(root)
    if check:
        cases = [  # banner verdict fixture (Claude ⇄ Muse E9)
            ("# Gate G3\n\nVerdict: SUBMIT\n\n- check 4: NO-SUBMIT for that check (fixed)\n", "G3 SUBMIT"),
            ("# Gate G3\nVerdict: NO-SUBMIT\n- blocking: check 6\n", "G3 NO-SUBMIT"),
            ("# Gate G3\nSUBMIT\n", "G3 verdict line missing"),
            ("Verdict: SUBMIT\nVerdict: NO-SUBMIT\n", "G3 verdict ambiguous"),
        ]
        for text, want in cases:
            got = g3_verdict(text)
            if got != want:
                print(f"FAIL make-ending.py --check: verdict {got!r} != {want!r}")
                return 1
        if et_time("2026-12-05T20:27:00+00:00") != "15:27 ET":
            print("FAIL make-ending.py --check: ET time")
            return 1
        print(f"PASS make-ending.py --check ({len(out_html)} bytes, zero network, verdict fixture 4/4, ET time)")
        return 0
    out = root / "ending.html"
    out.write_text(out_html, encoding="utf-8")
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```
