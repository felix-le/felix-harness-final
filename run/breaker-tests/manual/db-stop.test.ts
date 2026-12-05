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
