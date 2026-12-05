# VERIFY — how a claim is proven

## 1. Evidence tiers
| Tier | Meaning |
|---|---|
| `ran` | A command ran; its command, exit code and output are recorded |
| `read` | Code was read, not run |
| `hypothesis` | Inference |

Before a claim, write what the check measured, then what you claim. If the two differ, it is a hypothesis. A check that did not run is `NOT RUN` with a reason. G3 counts only `ran`. Evidence produced outside the harness (by the human or another session) counts as `ran` only if it is saved to a file in the repo.

**Skipped = NOT RUN.** Every test run records `pass / fail / skipped` counts. Never use `it.skipIf(...)` / `describe.skipIf(...)` on a value set in `beforeAll`: the condition is evaluated at collect time, so the test is skipped silently. (Run-1: 5 token cases were skipped from job 3 to step 7 while checks looked green.) Use a plain test that fails with a clear message instead.

## 2. RED (maker)
New tests must fail on an assertion about status or body. A failure from connection refused, import error or a missing name does not prove anything. Record the failing assertion.

## 3. GREEN (maker)
New tests pass, then the full suite. Only new failures count: compare with the last green commit.

## 4. Guard proof (breaker, T1 jobs only)
1. Make the copy **with allowed commands only**: `git worktree add "$TMPDIR/proof"`, and run it with `docker compose -p proof` on its own `API_PORT` (e.g. 8082). Never edit the real repo. No `cd`/`sed` into a temp folder outside the allow list (run-2: J2 guard proof was `NOT RUN` because the shell was denied). Every edit uses an absolute path under `$TMPDIR/proof`. A failed `cd` edits the real code (it happened in run-1).
2. Make ONE temporary break in the code the test protects.
3. Start the broken copy: `API_PORT=8082 docker compose -p proof up --build -d`, run `API_URL=http://localhost:8082 npm --prefix breaker-tests test`. It must fail, for that reason only.
4. Remove the copy: `docker compose -p proof down -v`, `git worktree remove --force "$TMPDIR/proof"`. Record the file:line of the break in `work/checks.md`.
5. A test that still passes on broken code protects nothing → report it as a failure.
6. Finish with `git diff --exit-code api/` in the real repo. Non-zero → restore it with `git checkout -- api/` and report it.

**Server lifecycle (by port, never by wrapper PID).** Before starting a server on port P: `curl -s http://localhost:P/health` must fail with connection refused. If it answers, a leftover server holds the port — do not start another one. To stop a server: find the listener **by port** and kill that PID, then re-verify the port is refused: macOS `pids=$(lsof -ti tcp:<port> || true); [ -n "$pids" ] && kill $pids` (empty-safe: `xargs kill` alone dies on an empty list), then `curl -s http://localhost:<port>/health` (expect connection refused); Linux `ss -ltnp` to find the listening PID, `kill <pid>`, then the same curl check. Never `kill` a tsx wrapper PID and assume the server is down; never trust "the process exited" without the port check. **Guard-proof servers:** the proof worktree server is started only after the port-refused check, and torn down with the port-based kill + refused re-check.

If a needed guard-proof command is denied, do not work around it: record `NOT RUN` with the reason; the orchestrator stops and the human fixes `.claude/settings.json`.

Typical breaks: remove the `owner_id` filter, remove `FOR UPDATE`, remove a schema, skip the auth hook, remove the body limit, change one status code.

## 5. What each aspect must prove
| Aspect | Check | Who |
|---|---|---|
| Contract | paths, fields, status codes, error shape | test-breaker |
| Auth (C1 ≠ none) | missing / bad / expired token → 401 | security-breaker |
| Ownership (C1 ≠ none) | other user's resource → 404 | security-breaker |
| Validation | edge values, wrong types, missing fields → 400 | test-breaker |
| Invariants under load | parallel requests keep data correct | test-breaker |
| Deadlock | opposite-direction operations never hang | test-breaker |
| Robustness | oversize / broken bodies; server stays up | security-breaker |
| Clean run | fresh clone → `docker compose up` → `/health` → suite passes | test-breaker |
| Docs | every BEYOND-SPEC row points to a passing test | doc-reviewer |

The day's cases: `work/domain/attack-cases.md` (from the cards).

### 5b. Framework test kit (prepared before the event; test scaffolding is allowed)

`breaker-tests/framework.test.ts` ships tests for framework-level failures (from run-2, green). Nothing of the day's spec is hard-coded: everything spec-specific lives in the **API profile** `breaker-tests/routes.ts`, filled by the **test-breaker of job 1** from `docs/CONTRACT.md` (the maker cannot: the hook lets only breakers write `breaker-tests/`). Profile fields: path prefix, id type + a missing id + a wrong-format id, auth (`none` / `bearer` / `header` + `headerName` per card C1) + `getToken`, error-code reader (the default already accepts `{error:{code,message}}` and `{error:"message"}`), non-JSON success routes. **A missing field fails job 1; never guess.**

**Always (every spec):**

| Case | Expected |
|---|---|
| Id of 3000 / 9000 / 15000 chars on the id route | Auth: no token → 401, with token → malformedIdStatus (CONTRACT). No auth: malformedIdStatus. Correct error shape. Above ≈ 16 KB Node answers 431: info only |
| Missing id and wrong-format id (enumeration) | Missing id → missingIdStatus (default 404); wrong-format id → malformedIdStatus. Two separate CONTRACT values — never asserted equal |
| Unknown route (with and without prefix), no token | 404 (no global auth) |
| Body over the limit, with `Content-Length` and chunked | 413, client can read the response (no reset) |
| Stalled body (declared, never sent) | Socket closes after the stall timer; `/health` still OK |
| Pool wait / lock / statement timeout | 503. **Maker test**, not black-box: short timeout via config, then cause the wait |
| DB container stopped (`manual/db-stop.test.ts`) | 503; recovers when the DB is back |
| NUL byte in **every** string field | 400 (kit implementation of `SECURITY.md` §3; runs from the first job with input routes) |
| "500 hunt": deliberately violate each CHECK / FK / UNIQUE / EXCLUDE constraint | Never 5xx; the code mapped in the plan |
| Id route with every CONTRACT method (`idRouteMethods` in the profile, e.g. DELETE / PATCH): missing and wrong-format id | Wrong-format id → malformedIdStatus, missing id → missingIdStatus (default 404), 422 for validation variants; never 5xx. No other method → only GET runs |
| Contention probe (`contended` in the profile): N parallel writes on one contended resource | **0 × 5xx**; conflicts are 409 or retried. No contended write in the CONTRACT → `{ none: "<reason>" }`, printed as NOT RUN with the reason |
| Non-JSON success route (profile) | Right status + header (e.g. `302` + `Location`), body as the spec says, never the JSON error shape |

**Only when a card is on:**

| Case | Expected | Card |
|---|---|---|
| Token signed with another secret, `alg: none`, expired, deleted user | 401 | C1 token / roles |
| Oversize body without a token | the order written in CONTRACT | C1 token / roles |
| UUID id in UPPER case in path and body | same id; returned lower case | id type uuid |
| Forced deadlock on opposite multi-row updates | the `40P01` retry (`SCAFFOLD.md`) writes **no duplicate** history row; "after" values come from `RETURNING` | C2 |
| **N parallel, partly overlapping inserts on one resource** (e.g. 50 bookings shifted by a few minutes) | exactly the non-overlapping ones succeed, the rest 409, **0 × 5xx** (run-4a: 503s from `40P01` / `57014` / `55P03`) | C2 / C3 |
| Generated unique codes in parallel | no duplicates; a user-chosen duplicate → 409 | C2 |
| Counter: create → 0; N parallel uses → N; reading stats does not count | exact counts | C2 |

**Kit rules (no hard-coded spec values):**
- No expected status is hard-coded in the kit; every expected status comes from PROFILE / CONTRACT (`malformedIdStatus`, `missingIdStatus`). A test that assumes 404 for a wrong-format id repeats D-21.
- The kit never requires the profile to have an auth-required id route. Token cases without one are NOT RUN (collect-time, with the reason), never FAIL.
- Job 1: fill PROFILE by editing the `= null` declaration in place — never append a second `export const PROFILE`. After filling, run the collection smoke check before any test: `grep -c '^export const PROFILE' breaker-tests/routes.ts` must print `1`, and the kit must collect (BUILD-HARNESS §3 check 13). A second declaration is a harness defect in the job file, fixed before any test runs.
- Contention probes pre-create all credentials before the measured burst (small batches in `beforeAll`). Minting credentials inside the burst is a probe-design defect, not an app defect. Do not widen the pool or weaken argon2 to satisfy a probe (SPEC wins).

**Kit stability (run-3 lost time on test bugs):** (C1 token) the breaker stack always runs with a known `JWT_SECRET` passed at `up`, so token tests run; missing → the test fails loudly, never skips. A test that needs `.git` skips **with a written reason** inside a `git archive` copy. The `raw()` socket helper settles once a full response arrived.

## 6. Test setup
- **Test commands always use `--build`:** `docker compose run --build --rm test`. Without it the old image runs old code (run-2).
- **Breakers on a clean clone always set `COMPOSE_PROJECT`** (e.g. `COMPOSE_PROJECT=g3clean`) and an `API_URL` matching that copy's port; without it they hit another app (run-2: 16 false failures).
- Clean-clone check at step 4, after the twist and at G3.
- **At G3 the clean machine matches the judging conditions:** a real `git clone` (not `git archive`) → `docker compose up` on **port 8080** with **no `.env` and no `JWT_SECRET`** → `/health` 200 → maker tests pass. Missing → the judge rejects. (Run-3 G3 used `git archive`, port 8093 and a test secret.)
- Save the raw Vitest output of step-7 and G3 runs to `work/raw/<check>.txt`.
- No GitHub Actions, no coverage threshold; the R → test matrix replaces them.
- Maker tests run in the compose `test` service on the same `app` database (no separate test DB); every test uses fresh random users.
- Breaker tests hit the running app at `API_URL`. Every test creates fresh users with random emails; nothing is deleted, so tests can run in parallel.
- Full suite under 2 minutes (estimate; neither run-1 nor run-2 timed it). Load tests are a separate group (`npm run test:load`), run on T1 jobs and at G3. **Any runtime change after step 7 (any path outside the G3-reuse allowlist) → re-run a short load + the invariant queries before G3.**
- **Full-suite re-run budget:** the full breaker suite runs **max 2 times per step-7 invocation** (2nd only if the 1st fails). The **G2 deep re-break** (full suite after the twist delta jobs, before step 7) runs only when the twist touched a T1 invariant; otherwise re-break the affected tests only. **G3 reuses the last green full run** only when `git diff --name-only <green-sha>` (committed **and** working tree) plus `git status --porcelain` list nothing outside `docs/ work/ chat-logs/ README.md beginning.html ending.html harness.html .gitignore MANIFEST.sha256 BUILD-REPORT.md`; `<green-sha>` = the `@<short-sha>` at the end of the most recent green full-suite row's Check cell in `checks.md`; the command and its output are a `checks.md` row. Anything else changed → re-run. **Flake rule:** a failure that passes in isolation is recorded once and does not trigger a full re-run. (2026-12-03 practice run: the ~460-test suite ran ≥12 times.)
- Known gap: T2/T3 jobs skip load tests, so such a job that breaks an invariant would only show at G3. After every job, run the invariant check queries in `work/domain/invariants.md` (seconds).
- The oversize → 413 test flaked (run-1 under parallel load; run-2 chunked 2–10%) because the server answered before reading the body and the client was reset; fixed with a bounded drain (`SCAFFOLD.md`). Keep load tests in their own run.
- **Exact test commands (D-27):** the maker suite runs from the repo root with an explicit file list (never a directory prefix, never bare): `npx vitest run tests/<file1>.test.ts tests/<file2>.test.ts …` (the job file names its files). The kit suite runs from inside `breaker-tests/`: `npm --prefix breaker-tests test`. The manual db-stop test runs only when Docker runs: `npm --prefix breaker-tests run test:dbstop` (never part of a suite run). FORBIDDEN — `npx vitest run tests/` (also picks up `breaker-tests/` — vitest filename filters are substrings); `npx vitest run` (runs everything, including `manual/`); bare `vitest` (same). Enforce with: `grep -rn "vitest run tests/" docs/ .claude/ harness-files/ --include="*.md"` — every hit must be a forbidden-list line or an explicit-file-list canonical form; zero bare invocations.
- **Flake example (NUL, D-26):** a test that passes in isolation in < 1 s and times out only after a saturating test is a scheduling flake, not an app defect: raise its timeout and/or move it earlier; record once, no full re-run.

## 7. `work/checks.md` row
One row per check, **all 7 columns in this order**:
```
| Check | Command | Exit | Pass / Fail / Skipped (counts) | Who | Time ET (from `date`) | Tier |
| J3 GREEN full suite | docker compose run --build --rm test | 0 | 30 / 0 / 0 | maker J3 | 23:03 | ran |
```
A row with a missing or misplaced column is invalid; the scribe validates **column order, not pipe count only** (8 pipes **and** Exit numeric, Tier ∈ {`ran`, `read`, `hypothesis`}, Time `HH:MM`) and fixes bad rows before every gate (run-3: the G3 judge rejected twice over columns; 2026-12-03 run: 5 misordered rows passed a pipe-count-only check). Skipped > 0 needs a reason; those cases are `NOT RUN`. Skipped counts are copied **from the real Vitest output**, never summarised. Every command the judge relies on (`git diff`, `git status`, clean clone, package list) is a row here: the judge has no shell.
