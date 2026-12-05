# 05 — How a claim is proven (verify)

**In short:** nothing is "pass" until it ran. Every conclusion carries a tier: ran / read / hypothesis. Every check is one 7-column row in `checks.md`.

Adapted from felix-workflow's VERIFY for an API + Docker project.

## 1. Evidence tiers

| Tier | Meaning |
|---|---|
| **ran** | A command ran; its command and output are recorded |
| **read** | Code was read, not run |
| **hypothesis** | Inference |

- Before a conclusion, write what the check measured, then what you conclude. If the two differ, it is a hypothesis.
- Anything not run is **NOT RUN** with a reason, never "pass".
- **Skipped = NOT RUN.** Every test run records `pass / fail / skipped`. Never use `it.skipIf(...)` on a value set in `beforeAll`: the condition is evaluated at collect time, so the test is skipped silently.
- G3 counts only **ran** (Q113).
- **Results produced outside the harness** (by the human, or another Claude session) count as **ran** only if the output is saved to a file in the repo. Seen only on a screen or in a transcript → **read**.

## 2. RED (maker)

- A new test must **fail for the right reason**: on an assertion about status or body.
- A failure from connection, import or a missing name does **not** count (Q124).
- Record the failing assertion and message in `checks.md`. **The maker gate rejects a job without a RED row** (04-job-flow.md §3).

## 3. GREEN (maker)

- New tests pass, then the full suite, **including the affected existing tests listed in the job file**.
- **Only new failures count:** compare the failing list with the last green commit (Q126).
- **Smoke run:** `docker compose up --build -d` → `/health` 200, then down. Required by the maker gate.

## 4. Guard proof (breaker, T1 jobs only)

1. Make the copy **with allowed commands only**: `git worktree add` to a temp folder, run it with `docker compose -p proof` on its own `API_PORT` (e.g. 8082). **Never edit the real repo** (Q125). No `cd` / `sed` into temp folders outside the allow list.
2. Make **one** temporary break in the code the test protects.
3. Run the tests. They must fail, and only for that reason.
4. Remove the copy (`git worktree remove`, `docker compose -p proof down`). Record the file:line of the break in `checks.md`.
5. A test that still passes on broken code protects nothing → report it as a failure.
6. Finish with `git diff --exit-code api/` in the real repo. Non-zero → restore and report.

**Server lifecycle (by port, never by wrapper PID).** Before starting a server on port P: `curl -s http://localhost:P/health` must fail with connection refused. If it answers, a leftover server holds the port — do not start another one. To stop a server: find the listener **by port** and kill that PID, then re-verify the port is refused: macOS `pids=$(lsof -ti tcp:<port> || true); [ -n "$pids" ] && kill $pids` (empty-safe: `xargs kill` alone dies on an empty list), then `curl -s http://localhost:<port>/health` (expect connection refused); Linux `ss -ltnp` to find the listening PID, `kill <pid>`, then the same curl check. Never `kill` a tsx wrapper PID and assume the server is down; never trust "the process exited" without the port check. **Guard-proof servers:** the proof worktree server is started only after the port-refused check, and torn down with the port-based kill + refused re-check.

A guard proof can also show that a fix is **not** needed: if the tests still pass with the fix removed, the fix is unproven. Keep only what a guard proof shows is needed.

Typical breaks: remove the `owner_id` filter, remove `FOR UPDATE`, remove a schema, skip the auth hook, remove the body limit, change one status code, drop an `EXCLUDE` constraint.

## 5. What each aspect must prove

| Aspect | Check | Who |
|---|---|---|
| Contract | paths, fields, status codes, error shape | test-breaker |
| Auth (C1 ≠ `none`) | missing / bad / expired token → 401 | security-breaker |
| Ownership (C1 ≠ `none`) | another user's resource → 404, unless the spec says otherwise (S15) | security-breaker |
| Validation | edge values, wrong types, missing fields → 400 | test-breaker |
| Invariants under load | parallel requests keep data correct, **0 × 5xx** | test-breaker |
| Deadlock | opposite-direction operations never hang | test-breaker |
| Robustness | oversize / broken bodies; the server stays up | security-breaker |
| Clean run | fresh clone → `docker compose up` → health → suite passes | test-breaker |
| Docs | every BEYOND-SPEC row points to a passing test | doc-reviewer |

The day's cases: `work/domain/attack-cases.md` (from the cards).

### 5b. Framework test kit (prepared before the event; test scaffolding is allowed)

`breaker-tests/` ships tests for framework-level failures. Nothing of the day's spec is hard-coded: everything spec-specific lives in the **API profile** `breaker-tests/routes.ts` (D6, F4).

**API profile (`routes.ts`)**, filled by the **test-breaker of job 1** from the CONTRACT (the maker cannot write it: the hook lets only breakers write `breaker-tests/`):

| Field | Example |
|---|---|
| Path prefix | `""` or `"/api"` |
| Id type + sample ids | `uuid` / `integer` / `code` (short string); one missing id, one wrong-format id (URL-safe) |
| Auth | `none`, `bearer` or `header` (card C1, S9). For `header`: the header name (e.g. `X-Api-Key`) + how to get a sample credential. For `bearer`: how to get a sample token |
| Error shape | read from the CONTRACT (e.g. `{ "error": "message" }` or `{ "error": { "code", "message" } }`) |
| **Id route** | a route with an id that **exists in the CONTRACT**, any method (GET, DELETE, PATCH…). None in the contract → the id cases are NOT RUN with that reason |
| Create route, non-JSON routes | e.g. `GET /{code}` → `302` |

**A missing field fails job 1;** never guess. Every case below reads the profile.

**Always (every spec):**

| Case | Expected |
|---|---|
| Id of 3000 / 9000 / **15000** chars on the id route | With auth: no token → 401, with token → malformedIdStatus (CONTRACT). No auth (`none`): malformedIdStatus. Correct error shape. Above ≈ 16 KB Node answers 431: information only |
| Wrong-format id (per the profile's id type) | malformedIdStatus (CONTRACT) |
| Unknown route | 404 (no global auth), also without a token |
| Body over the limit, with `Content-Length` and chunked | 413, the client can read the response (no reset) |
| Stalled body (declared, never sent) | socket closes after the stall timer; `/health` still OK |
| Pool wait / lock / statement timeout | 503. **A maker test**, not black-box |
| DB container stopped | 503; recovers when the DB is back |
| NUL byte in every string field | 400 |
| "500 hunt": deliberately violate each CHECK / FK / UNIQUE / EXCLUDE constraint | never 5xx; the code mapped in the plan (02-agents.md §3) |
| Non-JSON success route (profile) | the right status + header (e.g. `302` + the right `Location`), body as the spec says (usually empty), **never** the JSON error shape |
| Enumeration: missing ids / codes of several kinds | Missing id → missingIdStatus (default 404); wrong-format id → malformedIdStatus. Two separate CONTRACT values — never asserted equal. A missing id and a not-yours id share the missingIdStatus (nothing tells "does not exist" from "not yours") |

**Only when a card is on (cards/INDEX.md):**

| Case | Expected | Card |
|---|---|---|
| Token signed with another secret, `alg: none`, expired, deleted user | 401 | C1 `token` / `roles` |
| Oversize body **without a token** | the order written in the CONTRACT | C1 `token` / `roles` |
| UUID id in UPPER case in path and body | same id; returned lower case | id type `uuid` |
| Forced deadlock on opposite multi-row updates | the `40P01` retry (08-stack-scaffold.md §4b) writes **no duplicate** history row; "after" values come from `RETURNING` (10-load.md §2) | C2 |
| Generated unique codes in parallel | no duplicates; a user-chosen duplicate → 409 | C2 |
| Counter: create → 0; N parallel uses → N; reading stats does not count | exact counts | C2 |
| **N parallel, partly overlapping inserts on one resource** (e.g. 50 bookings shifted by a few minutes) | exactly the non-overlapping ones succeed, the rest 409, **0 × 5xx** | C2 + C3 |

**Kit rules (no hard-coded spec values):**
- No expected status is hard-coded in the kit; every expected status comes from PROFILE / CONTRACT (`malformedIdStatus`, `missingIdStatus`). A test that assumes 404 for a wrong-format id repeats D-21.
- The kit never requires the profile to have an auth-required id route. Token cases without one are NOT RUN (collect-time, with the reason), never FAIL.
- Job 1: fill PROFILE by editing the `= null` declaration in place — never append a second `export const PROFILE`. After filling, run the collection smoke check before any test: `grep -c '^export const PROFILE' breaker-tests/routes.ts` must print `1`, and the kit must collect (BUILD-HARNESS §3 check 13). A second declaration is a harness defect in the job file, fixed before any test runs.
- Contention probes pre-create all credentials before the measured burst (small batches in `beforeAll`). Minting credentials inside the burst is a probe-design defect, not an app defect. Do not widen the pool or weaken argon2 to satisfy a probe (SPEC wins).

**"NUL byte in a string" means every string field** of the spec: this is how the kit implements 09-security.md §3, not a new rule. It runs from the first job with input routes.

**Keep the kit stable:**
- (C1 `token` / `roles`) The breaker stack always runs with a known `JWT_SECRET` passed at `up`, so token tests run; missing → the test fails loudly, never skips.
- A test that needs `.git` skips **with a written reason** inside a `git archive` copy.
- The `raw()` socket helper settles once a full response has arrived.

## 6. Test setup (Q121–Q130)

- **Test commands always use `--build`:** `docker compose run --build --rm test`. Without it the old image runs old code.
- **Breakers on a clean clone always set `COMPOSE_PROJECT`** (e.g. `g3clean`) and an `API_URL` for that copy's port; otherwise they hit another app.
- Maker tests run in the compose `test` service on the same `app` database (no separate test DB). Breakers hit the running app at `API_URL` (default `http://localhost:8080`).
- Every test creates fresh users with random names; nothing is deleted. **Every test data value that must be unique (alias, code, name) carries a random suffix per test file**; shared fixed values collide between breaker files.
- **Breaker re-runs use the exact command written in the job file.** A bare `vitest` run that also picks up `manual/` tests is forbidden; the command is a row in `checks.md`. **Exact commands (D-27):** maker suite from the repo root with an explicit file list: `npx vitest run tests/<file1>.test.ts tests/<file2>.test.ts …` (the job file names its files; never a directory prefix, never bare); kit suite: `npm --prefix breaker-tests test`; manual db-stop, only when Docker runs: `npm --prefix breaker-tests run test:dbstop` (never part of a suite run). FORBIDDEN — `npx vitest run tests/` (also picks up `breaker-tests/` — vitest filename filters are substrings); `npx vitest run` (runs everything, including `manual/`); bare `vitest` (same). Enforce with: `grep -rn "vitest run tests/" docs/ .claude/ harness-files/ --include="*.md"` — every hit must be a forbidden-list line or an explicit-file-list canonical form; zero bare invocations.
- **One transient network error** (e.g. `ECONNRESET`) that does not reproduce on one re-run is recorded as transient, not as a defect.
- The full suite runs in under 2 minutes (estimate, never timed). Load tests are a separate group, run on T1 jobs and at G3.
- **Full-suite re-run budget (2026-12-03 practice run: the ~460-test suite ran ≥12 times):** the full breaker suite runs **max 2 times per step-7 invocation** (2nd only if the 1st fails). The **G2 deep re-break** (full breaker suite after the twist delta jobs, before step 7) runs only when the twist touched a T1 invariant; otherwise re-break covers the affected tests only. **G3 reuses the last green full run** only when `git diff --name-only <green-sha>` (committed **and** working tree) plus `git status --porcelain` list nothing outside `docs/ work/ chat-logs/ README.md beginning.html ending.html harness.html .gitignore MANIFEST.sha256 BUILD-REPORT.md`; `<green-sha>` = the `@<short-sha>` at the end of the most recent green full-suite row's Check cell in `checks.md`; the command and its output are a `checks.md` row. Anything else changed → re-run. **Flake rule:** a failure that passes in isolation is recorded once (checks.md row) and does not trigger a full re-run. Worked example (NUL, D-26): a test that passes in isolation in < 1 s and times out only after a saturating test is a scheduling flake, not an app defect — raise its timeout and/or move it earlier; record once, no full re-run.
- **Any runtime change after step 7** (any path outside the G3-reuse allowlist above) **→ re-run** a short load and the invariant queries before G3.
- Clean-clone check at step 4, after the twist and at G3.
- **At G3 the clean machine matches the judging conditions:** a real `git clone` (not `git archive`) → `docker compose up` on **port 8080** with **no `.env` and no `JWT_SECRET`** → `/health` 200 → maker tests pass. Missing → the judge rejects.
- No GitHub Actions, no coverage threshold; the R → test matrix replaces them.
- **Known gap:** T2/T3 jobs skip load tests, so such a job that breaks an invariant shows only at G3. After every job, run the invariant check queries of `work/domain/invariants.md` (seconds).
- **Save raw output:** every Vitest run of step 7 and G3 goes to `work/raw/<check>.txt` so the judge can compare numbers.
- The oversize → 413 test uses a bounded drain (08-stack-scaffold.md §4b). Load tests still run separately.
- Agent prompt = job-file path + named sections + line ranges only, never “read whole core”. Scribe checks prompts contain ≤2 paths + no `cat` (hypothesis, checkable in log).

## 7. `checks.md`

One row per check, **all 7 columns, in this order**:

```
| Check | Command | Exit | Pass / Fail / Skipped (counts) | Who | Time ET (from `date`) | Tier |
| J3 GREEN full suite | docker compose run --build --rm test | 0 | 30 / 0 / 0 | maker J3 | 23:03 | ran |
```

- A green full-suite row ends its Check cell with `@<short-sha>` of the tested commit (e.g. `Step7 GREEN full suite @abc1234`), so G3 reuse can name it.
- A row with a missing or misplaced column is invalid. **The scribe validates every row's column order, not pipe count only** (8 pipes **and** Exit numeric, Tier ∈ {`ran`, `read`, `hypothesis`}, Time `HH:MM`) and fixes the shape in the background; before each gate the orchestrator confirms the scribe's last check is clean. (2026-12-03 run: 5 misordered rows passed a pipe-count-only check.)
- Skipped > 0 needs a reason; those cases are NOT RUN. Skipped counts are copied **from the real Vitest output**, never summarised.
- Every command the judge relies on (`git diff`, `git status`, clean clone, package list) is a row here: the judge has no shell (06-judge-rules.md §1).
