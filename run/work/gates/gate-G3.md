# Gate G3 (judge, main 2e06098)

Verdict: NO-SUBMIT

Reason in one line: no product defect is open, but the pre-G3 checklist (JUDGE-RULES §10) has no rows in `work/checks.md`, the clean-machine run and the load run do not cover the last code change (J31), and several records are stale. 5 blocking conditions, 0 escalations. Rule basis: §1 (2 hidden tests, 3 security, 4 load), §5, §5b, §5d, §10, §11. I have no shell: every line below is `read` of a file unless marked `ran` (the tier the file itself states).

## 1. Pre-G3 checklist rows (§10)
No row for any of the 11 items exists in `work/checks.md` (the file ends at line 146, "G3 rerun step7-short rerun", 17:16). The orchestrator's message is not evidence (§5d). Status:

| # | Item | Result | Source |
|---|---|---|---|
| 1 | STATUS = git log | FAIL. `STATUS.md:14` Job says "J1-J30 merged ... X52 breaker filter fix running"; git has J31 (42c612a) and J32 (8f37d7b) merged and the X52 fix done (c1256ce). Last commit is 2e06098, STATUS.md:18 names 8f37d7b (allowed by STATUS.md:34 rule for the green suite, but Job is stale) | `.git/logs/HEAD:86-92`, STATUS.md:14,18 |
| 2 | `git status --porcelain work/ docs/` empty | FAIL on the snapshot given at start: `?? work/twist2.md`. No row | gitStatus at start |
| 3 | `checks.md` valid | FAIL. Misordered rows: lines 12, 29, 31, 35, 50, 84, 133. Tier "T1" (not ran/read/hypothesis): lines 20-28, 33-34, 42-43, 57-58, 66-68, 75-80, 85, 91, 95, 98-105, 106-112, 125-131. Time not HH:MM: lines 44, 62, 84. Duplicate J22 rows 106-108 and 125-127 | checks.md |
| 4 | Doc review exists, no FAIL | FAIL. `doc-review-2.md` item 16 "Stale state" is FAIL; J28/J30 fixes were never re-reviewed; fix list items 6-7 (BEYOND-SPEC run, G3 clean clone) still open | doc-review-2.md:19,33-40 |
| 5 | BEYOND-SPEC complete | FAIL. `docs/BEYOND-SPEC.md` has 10 rows (D51-D60, twist 1 only). J31 changed webhook worker behaviour (independent deliveries); no row. Twist-2 [NGAYM] decisions also absent | BEYOND-SPEC.md:7-16, break-J31.md:4 |
| 6 | Clean machine as judged | FAIL / NOT RUN at HEAD. Clean clones ran at c1256ce and af8f03a (before J32): maker 535/2/0 twice and 536/1/0, 534/3/0 (Vitest output). The 537/537 runs after J32 were on the main checkout, not a real clone | checks.md:135,141-142; g3-2-maker-1.txt:274-275; g3-2-maker-2.txt:315-316; g3-3-maker-main-up.txt:253-254 |
| 7 | Load after last change | FAIL. `api/` changed after the capacity run (J31 commit 42c612a is after the 16:46 capacity run; `break-G3-test.md:53` says "Load/capacity not repeated"). Invariant queries in break-J31.md:5 are not a load run | break-G3-test.md:53, break-J31.md:5 |
| 8 | Packages | NOT RUN: no row | checks.md |
| 9 | 503 paths on the last commit | NOT RUN: no row after J20 (checks.md:98-105). Gate G2 M7/M8 owners ("scribe before G3", "orchestrator at pre-G3") did not deliver | gate-G2-twist2.md:63-64 |
| 10 | Raw output of G3 runs | PASS (read). `work/raw/g3-*.txt`, `g3-2-*.txt`, `g3-3-maker-main-up.txt`, `J31-maker-1..3.txt`, `J32-up-run1/2.txt`, `J32-down-run.txt` exist. J32 raw files ARE on main (contrary to the orchestrator note); they have no `checks.md` row | Glob work/raw |
| 11 | Layout check `--clean-clone` | NOT RUN with `--clean-clone`; the run reported by the orchestrator lists 11 unexpected files, no row, no raw file | none |

## 2. Decisions on the orchestrator's proposals and evidence
| Id | Decision | Rule applied |
|---|---|---|
| G3-1 maker 537/537 on the main checkout counts as the clean-machine maker run | Reject | §10 #6, VERIFY §6 (real clone, port 8080, no .env) |
| G3-2 record the 11 layout files as known deviations, delete none | Accept, with conditions (see C1: row with raw output; DECISIONS row naming each file and why; the clean-clone run shows exactly those 11) | §1 priority 5 (documentation only: none of the 11 touches spec, security or invariants; `tools/snapshot.sh` read, text-only, no secrets); evidence files are not deleted |
| G3-3 capacity section 4 | Accept the 13 rows as `ran` at c1256ce: 150.0 RPS x 60 s p95 6.7 ms, spike 400 RPS p95 15.1 ms, 0 5xx, race 50x201 + 150x409, 7 invariant queries 0 rows (checked against g3-capacity.txt:26,27,52,56,61,70, CAPACITY.md:123-135). Not accepted for HEAD (C2). DB 57.0% vs target 60% is a stated PASS with small margin: accepted, measured | §5, §10 #7 |
| G3-4 breaker main 871 / 2 / 3 skipped | Accept both failures as test-side (step7-short `\bpg\b` regex false positive, rerun 26/0/0; j31-concurrency env unset, rerun 1/0/0). Skipped 3: one has a written reason (`security/webhooks.test.ts:42` DNS `it.skip`); the 2 in `webhooks.test.ts` have no reason in the report and no `skip` text in the file: record as NOT RUN | §5b, g3-2-breaker-main.txt:151,203,311 |
| G3-5 small-hold 82/82, receiver files 33/0, security 75/75 rerun | Accept as `ran` for the commits they ran on (af8f03a, c1256ce). Note: break-G3-test.md says "33 across 5 files", raw shows 6 files (6+5+5+16 over 2 files+1) | §5d; g3-2-breaker-small-hold.txt:41, g3-2-breaker-webhooks-seq.txt |
| G3-6 maker clean-clone failures (X48/X52/J29) | Not a pass. Cause "test service shares the DB with the running api worker" was `read`; J32 (own test DB) then gave 537/537 x3 with the app up and once down (J32-up-run1/2, J32-down-run, g3-3: each 45 files, 537 passed, 0 reported skipped, `ran`). Accept J32 as fix on main; the clean-clone proof is C1 | §1 priority 2, §5b |
| G3-7 accepted risks D1, X52, refund-lock proof gap (M10-b), M10 | Accept as accepted-risk rows. D1 text (DECISIONS.md:62, dated 16:16) predates J31 and J32 and must be updated | §11(b), §1 priority 4 |

## 3. Blocking conditions (5; each needs a record or a rerun, no new product code expected)
| Id | Condition | Owner |
|---|---|---|
| C1 | Clean machine at HEAD (items 6, 10, 11): real `git clone` of origin/main HEAD, no `.env`, no `JWT_SECRET`, main stack stopped, `docker compose up --build` on :8080, `/health` 200; README curls 1-5; `docker compose run --build --rm test` with the app up, pass/fail/skipped copied from Vitest; `python3 tools/check-layout.py --phase g3 --clean-clone` output. Raw files `work/raw/g3-4-*.txt`, one row each | test-breaker G3 + orchestrator |
| C2 | Load and security after the last api change (item 7): a row proving which `api/` files changed since c1256ce (`git diff --name-only c1256ce..HEAD -- api/`) and since af8f03a; rerun `breaker-tests/load/g3-capacity.ts` (fresh DB, grader profile, may be shortened to 150 RPS x 20 s plus race and invariants) at HEAD; rerun the `security/` webhook files at HEAD; add commit hash to CAPACITY.md section 4 | test-breaker + security-breaker |
| C3 | Records (items 1, 2, 3): STATUS Job, Step, Last commit, Gate and "X52 fix running" match `git log`; `work/twist2.md` committed or listed; fix every invalid `checks.md` row named in section 1 #3; add rows for J31 maker x3, J32 x3, the 17:25 main run (with raw file names) and one row per pre-G3 item 1-11; record the 3 skipped breaker tests as NOT RUN with reasons | scribe |
| C4 | Docs (items 4, 5): BEYOND-SPEC rows with passing tests for the J31 worker behaviour (`breaker-tests/security/j31-concurrency.test.ts`, `tests/webhook-attempts.test.ts`) and for each twist-2 [NGAYM] decision that has code; a doc review round 3 that closes doc-review-2 item 16 and fixes 1-7 (README.md:9 sha vs STATUS.md:18, webhook NOT RUN texts, X52 note, 537/537 vs 535/535 wording, TRACEABILITY `pending` cells) | doc-reviewer + scribe |
| C5 | Packages and 503 paths (items 8, 9): a row listing root `package.json` and `breaker-tests/package.json` dependencies against `SCAFFOLD.md` section 1; a row naming the tests for pool, lock and statement timeout 503 and their result on HEAD (the C1 maker run counts if the test names are listed) | orchestrator + scribe |

When C1-C5 rows exist, I re-read only those rows (no new breaker round needed unless C1 or C2 fails). Time: C1 about 12', C2 about 6'; both fit before the 18:15 freeze. If C1 or C2 fails on a product cause, a fix-sized job is allowed until 18:15; after 18:15 only an accepted-risk row and re-judgement.

## 4. Escalations
None (0 of 3). Every open point is decided by §5, §5b, §10 and the priority order.

## 5. Previous gate Missed lines (§11, gate-G2-twist2.md:54-66)
| Id | Owner check | Result |
|---|---|---|
| M1, M2 | orchestrator, scribe | STATUS.md:26 `last_usage_reading` still "—"; token proxy only (STATUS.md:25). Accepted: human instruction, recorded |
| M3 (5,000-label seat create) | J24a test, step 7 | Owner named; no raw file found by me: NOT VERIFIED |
| M5, M6 | J25b, J23 tests | Merged with breakers 27/27, 113/113 per log; read, not re-run |
| M7, M8 (503 paths, evidence row) | scribe, orchestrator | NOT DELIVERED, carried into C5 |
| M9 (old tests changed by name) | each maker | No file list seen: NOT VERIFIED |
| M10 | scribe | Delivered: DECISIONS.md:52-54 (M10-a/b/c), :39,43,45,47-48 |

## Missed (nobody has checked yet; owner per §11)
| Id | What | Owner |
|---|---|---|
| M1 | Hidden-test risk D1: webhook retry gap drift under load. Breaker files are green after J31 (33/33), the maker flake is explained by J32, but a grader test with tight retry timing on a loaded machine has not been run at HEAD | accepted-risk row update in DECISIONS (orchestrator), C1 maker run |
| M2 | `security-breaker` role for J31: `break-J31.md` is one file with no role; SSRF re-check on retries and lease handling were exercised only through existing `security/` files | C2 (security-breaker) |
| M3 | 2 skipped tests in `breaker-tests/webhooks.test.ts` have no visible reason | scribe (C3) |
| M4 | Test env variable names inconsistent (SEC_DB_CONTAINER, J17B_DB, DB_CONTAINER, DC_PROJECT); a stranger judge running breaker tests gets false failures | doc-reviewer: README line in C4 |
| M5 | Receiver files must run one at a time on a receiver stack; running together gives false failures | README note (C4) |
| M6 | Docs still say 535/535 at b8e95d1 in HARNESS.md:95, TIMELINE.md:83, FINAL-REPORT.md:28; latest green is 537/537 | scribe (C3/C4) |
| M7 | `tools/check-layout.py` accepts none of the 11 files; fix by DECISIONS row (G3-2), not by editing the checker during the freeze | orchestrator |
| M8 | Time-to-freeze not checked by me (no shell, no `date`): the orchestrator computes it from `date` before starting C1 | orchestrator |
| M9 | break-G3-test.md "33 across 5 files" vs 6 files in raw | scribe |
