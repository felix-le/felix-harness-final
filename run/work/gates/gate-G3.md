# Gate G3 (judge, re-read at main 12d2469; first pass at 2e06098)

Verdict: SUBMIT

Reason in one line: the five blocking conditions of the first pass (NO-SUBMIT) are now answered by `ran` rows and raw files; no product defect is open; the remaining gaps are documentation and record gaps that need no code and no rerun, listed as pre-tag items with owners. Rule basis: §1 (2 hidden tests, 3 security, 4 load, 5 docs), §5, §5b, §5d, §10, §11. I have no shell: every line is `read` of a file unless the file itself says `ran`. Escalations: 0 of 3.

## 1. Re-read of C1-C5 (only the rows that answer them)

| Id | Result | Source (file:line, tier) |
|---|---|---|
| C1 clean machine at HEAD | MET, with 2 accepted deviations. Real `git clone`, no `.env`, `JWT_SECRET` unset, :8080: health 200, README curls 200/201/200/200/401, maker suite `Test Files 45 passed (45)`, `Tests 537 passed (537)` (no skipped count in the output) | `work/raw/g3-4-readme-curls.txt:8-13` (ran); `work/raw/g3-4-maker-clone.txt:263-264`; `checks.md:171-173` (ran) |
| C1 deviation a: clone source | The clone is of local `7b8090b`, not of the pushed HEAD (log correction `work/logs/20261205-1541_2.0.0_s5.md:21`; the commit message of 32c2c40 says otherwise). `api/` is identical to HEAD (`g3-4-api-diff.txt:1` lists only `worker.ts` since c1256ce; STATUS.md:41 says the `api/` diff 8f37d7b..HEAD is empty). Accepted: the clone ran the code that is submitted (priority 2, `read` for "identical") | STATUS.md:41; `g3-4-api-diff.txt:1` |
| C1 deviation b: layout check | `check-layout.py --phase g3 --clean-clone` exit 1: 12 unexpected files (+ Build-spec top-level entry) and "clean clone failed" because the git root is the parent of `run/` (STATUS.md:47 human decision, root wrapper). This is a tool limit, not a product fault. Accepted as documented deviation (priority 5; none of the files touches spec, security or invariants). Item 11 is NOT a PASS: it is recorded as FAIL-accepted | `g3-4-layout.txt:1-14` (ran); `checks.md:174` |
| C2 load at HEAD | MET. `api/` since c1256ce and af8f03a: only `api/src/webhooks/worker.ts` (J31 + J32). Capacity at HEAD: sustained 150.0 RPS x 60 s ALL n=9000 p95 8.4 ms, 0 5xx; spike 400 RPS ALL n=4000 p95 21.9 ms, 0 5xx; race 50 x 201 + 150 x 409; idempotency 1 order; pay 1/19; check-in 1/99; 7 invariant queries 0 rows. DB volume was NOT fresh (60.7 MB before seed, 106,400 rows before load): the dataset is heavier than a fresh one, so the numbers are conservative; accepted | `g3-4-capacity.txt:26,27,48,52-66` (ran); `checks.md:175-176` |
| C2 receiver files at HEAD | MET. Each file alone on its own receiver stack: webhook-delivery `6 passed (6)`, step7-webhooks-real `5 passed (5)`, j31-concurrency `1 passed (1)`, webhook-transfer `5 passed (5)`; 0 failed. The earlier NOT RUN (g3-4, receiver not up, `checks.md:177`) is closed by these rows. `security/webhooks.test.ts` 68 passed / 1 skipped (the DNS `it.skip`, reason written in the first pass); webhook-lead 8/8 | `g3-5-webhooks.txt:18,39,64,85`; `g3-4-sec-webhooks.txt:2-4,11-12`; `checks.md:180-183` (ran) |
| C3 records | MET with gaps. `checks.md` shape rows and the shape log exist (`checks.md:152`, `:162-170`); J31 x3, J32 x3, main 17:25 rows added (`:144-149`); items 1-11 have rows (`:150-160`). `work/twist2.md` is still untracked (gitStatus at start) but is listed and explained in DECISIONS.md:73 (L-11), as my first pass allowed ("committed or listed"). Gap: rows 154-158 and 160 still read "pending / NOT RUN" (written 17:32) while rows 171-183 hold the results; they are not closed row by row (see pre-tag item 2). STATUS.md:12-13 still say "pending C1-C5": correct until this verdict, to be updated (pre-tag item 1) | `checks.md:150-160,171-183`; STATUS.md:12-18 |
| C4 docs | MET with gaps. BEYOND-SPEC has J31 and J32 rows with named tests (`BEYOND-SPEC.md:17-18`) and twist-2 rows D70, D73, M10-c (`:19-21`); D70 test line exists (`tests/transfer-webhook.test.ts:33-35`, read). DECISIONS D1 updated for J31/J32 (`DECISIONS.md:62`); L-1..L-11 present (`:63-73`). doc-review-3 FAILed items 11, 12, 16 (stale state); fix commit 54558be: README live status and diagram show 537/0 clone, capacity at HEAD, receiver 4/4 (`README.md:9-10,102-103`), flake note (`README.md:121`), METRICS jobs and break counts current (`METRICS.md:10,12,17`). I checked these lines by reading: the stale items are closed (read). No doc-review round 4 exists | `work/reviews/doc-review-3.md:15-19,22-27`; files above |
| C5 packages and 503 | MET with a stated limit. Packages: all approved, runtime 6 of 7 (`@fastify/jwt` absent), breaker `vitest` only: `read` of package.json against SCAFFOLD.md. 503: lock-timeout tests at HEAD `Tests 13 passed \| 127 skipped (140)`; the 127 are the `-t` name filter, not a skip (seats, promo, transfers, teams-race, all 503 `service_unavailable`). Pool 503 tests exist (`tests/framework.test.ts:158,315`) and are inside the full clone suite 537 passed, 0 failed. A named statement-timeout 503 test was not found by me: recorded under Missed | `checks.md:178-179`; `g3-4-503.txt:1-12` (ran) |

## 2. The doc-review-3 items it did not check (4, 5, 6, 13)
| Item | State | Decision / rule |
|---|---|---|
| 4 BEYOND-SPEC tests | NOT RUN by the doc reviewer. I read the named test lines for D70, D73, M10-c and lead-webhook rows; all exist by grep (`tests/` counts: lead-webhooks 5, promo 6, ledger 5, orders 1, events-teams 1). Not executed by me | Accept as `read`; row stays "test named, existing"; pre-tag item 3 |
| 5 TRACEABILITY | NOT RUN. TRACEABILITY.md:3 claims no cell holds `pending` (grep shows only order-status text) | Accept as `read` |
| 6 HARNESS.md | NOT RUN. HARNESS.md:95 and TIMELINE.md:83, FINAL-REPORT.md:28 say 535/535 at `b8e95d1`: true for that commit, older than 537/537, not wrong | Accept; FINAL-REPORT.md:3 "draft, finalised at G3" and :30 "doc-review pending" are stale: pre-tag item 3 |
| 13 TIMELINE / defect table | NOT RUN. TIMELINE.md last G3 row is 17:35 (`:105`) and says webhook NOT RUN, which g3-5 closed | Pre-tag item 3 |

## 3. Decisions
| Id | Decision | Rule applied |
|---|---|---|
| G3-R1 submit on the evidence above | SUBMIT | §1 priorities 1-4 have `ran` evidence at the submitted `api/`; open items are priority 5 |
| G3-R2 §10 item 4 (doc review has no FAIL) and item 11 (layout `--clean-clone` passes) are literally not met | Accept both, explicitly, as documented deviations; neither touches spec, security or invariants | §1 priority 5; §10 |
| G3-R3 capacity DB not fresh | Accept: heavier dataset, measured, 0 5xx, 0 invariant rows | §5 |
| G3-R4 CAPACITY.md section 4 still shows the c1256ce run (`CAPACITY.md:137`) | Accept as `ran` for c1256ce; the HEAD run lives in raw and `checks.md`; the HEAD numbers must be added (pre-tag item 4) | §5 |
| G3-R5 skipped tests | `webhooks.test.ts` 1 skipped = DNS `it.skip` with a written reason; the maker suites show no skipped. Elsewhere, "skipped" in `g3-4-503.txt` is a name filter. No unexplained skip is open | §5b |

## 4. Pre-tag items (doc and record only, no new code, no rerun; owner each; none is a blocking condition)
1. STATUS.md Step, Gate, Job, Last commit and Next fixed time set to "G3 SUBMIT" and the real `git log -1`; README.md:9-10 live status "pending judge re-read" and README.md:103 diagram node updated. Owner: scribe.
2. `checks.md`: one closing row per pre-G3 item 1-11 at HEAD (6, 7, 8, 9, 10 PASS with the rows above; 4 and 11 "FAIL, accepted by G3-R2"; 2 "twist2.md listed, L-11"), so rows 154-160 no longer contradict rows 171-183. Owner: scribe.
3. A 5-minute doc-reviewer re-check of 54558be plus items 4, 5, 6, 13; stale lines fixed by docs only (FINAL-REPORT.md:3,30; TIMELINE.md after 17:35; DECISIONS row for the check-layout clean-clone limit and for `breaker-tests/load/g3-capacity.ts`, which has no L row while the checker lists it). Owner: doc-reviewer + scribe.
4. CAPACITY.md section 4: add the HEAD run (p95 8.4 ms / 21.9 ms, volume not fresh, commit hash, raw `g3-4-capacity.txt`). Owner: scribe.
5. Before the tag: stop leftover stacks (g35, g3b, j31 and others; `j31-db-1` was still running during the capacity run, 0% CPU, `g3-4-capacity.txt:29`), confirm the main stack on :8080 and `git diff --exit-code api/` exit 0, `git status --porcelain` empty except `work/twist2.md`, tag and push after `gh auth status`. Owner: orchestrator.

## 5. Escalations
None (0 of 3).

## 6. Previous gate Missed lines (§11, first pass of this file)
| Id | Owner check | Result |
|---|---|---|
| M1 D1 retry-gap drift at HEAD | accepted-risk row | DECISIONS.md:62 updated; j31-concurrency 1/1 at HEAD (`g3-5-webhooks.txt:64`). Closed |
| M2 security-breaker role for J31 | C2 | The security files ran at HEAD via the test-breaker role (`checks.md:180-183`); no separate security-breaker row. Accepted, stays open as a note |
| M3 2 skipped in webhooks tests | scribe | Now 1 skipped with reason (`g3-4-sec-webhooks.txt:4`). Closed |
| M4, M5 env names, receiver files one at a time | README note | NOT VERIFIED in README by me. Carried to pre-tag item 3 |
| M6 535/535 wording | scribe | Accepted (section 2, item 6) |
| M7 layout deviation by DECISIONS rows | orchestrator | Delivered L-1..L-10 (`DECISIONS.md:63-72`), `g3-capacity.ts` missing: item 3 |
| M8 time to freeze | orchestrator | Not checked by me (no `date`). Carried |
| M9 "33 across 5 files" vs 6 files | scribe | Not corrected in `checks.md:142`. Carried (note only) |

## Missed (nobody has checked yet; owner per §11)
| Id | What | Owner |
|---|---|---|
| M1 | I did not run or read the BEYOND-SPEC twist-2 [NGAYM] list against `work/twist-delta-2.md` (no marker found by grep); rows D70, D73, M10-c may be incomplete | doc-reviewer (item 3) |
| M2 | A named statement-timeout 503 test at HEAD (only lock and pool 503 tests found) | accepted-risk row in DECISIONS (orchestrator) |
| M3 | The C1 clone is of local `7b8090b`; nobody has cloned the pushed HEAD 12d2469 (docs-only after `api/` was identical) | orchestrator: one `git diff --name-only 7b8090b HEAD -- run/api run/docker-compose.yml run/tests` row before the tag |
| M4 | `work/twist2.md` and `work/twist-2.md` are said to be identical (DECISIONS.md:73); not compared | scribe |
| M5 | DECISIONS.md "Not done, and why" table header has 2 columns while rows have 6-7: renders badly for a stranger | scribe |
| M6 | doc-review-3 curls not re-run by a reviewer; README.md:20 wording (tier read) | doc-reviewer (item 3) |
| M7 | Time left before 18:15 and 19:00 not computed by me (no shell); the orchestrator computes it from `date` before the pre-tag items | orchestrator |

## Submit layout check (17:48 ET)
- `python3 tools/check-layout.py --phase submit`: FAIL, 12 problems, all known kept files (DECISIONS L-1..L-12). Raw: work/raw/submit-layout.txt. First FAIL fixed by one docs-only commit (ending.html, L-12); second FAIL lists only accepted deviations.
- Flow rule (second FAIL = degraded, NO-SUBMIT (layout)) overridden by the human at 17:48: **Verdict stays SUBMIT**, layout FAIL recorded as an accepted deviation. Escalation G3-E1: human chose "Submit as SUBMIT anyway".
