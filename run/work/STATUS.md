# STATUS

| Field | Value |
|---|---|
| Harness | 2.0.0 |
| Base branch | main |
| Branch | main |
| Worktrees open | wt-J15, wt-J22, wt-J23, wt-J24a, wt-J24b1, wt-J24b2, wt-J25, wt-J25b, wt-J27 (branches merged, worktrees not removed); wt-J28 (job/J28-doc-fixes, at 4703a32) |
| run_start | 10:50 ET (2026-12-05) |
| Cards | C1 roles, C2, C3, C4 (G1 approved) |
| Session | s5 |
| Step | submit: tag, push, cleanup |
| Gate | G3 SUBMIT (e15fda0, 17:44; work/gates/gate-G3.md) |
| Job | all jobs merged J1–J32 (J31 webhook worker fix, J32 test DB isolation; J26 unused); X52 breaker filter fix done (c1256ce); J33 docs commit 289f2c9 on main at 17:29 |
| Timebox | 0' / 25' |
| Next fixed time | 18:15 feature freeze (moved from 17:30 by the human at 17:05; fix-sized jobs only, and only for a real problem found by the G3 rerun; after 18:15 docs and checks only; 19:00 submit deadline unchanged) |
| Open escalations | none |
| Last green commit | 8f37d7b (maker suite 537/537 on main with the app stack up, ran 17:25; work/raw/g3-3-maker-main-up.txt) |
| External AI | allowed (organizer gate D1, human at /preflight) |
| Muse API | ON |
| Gemini API | ON |
| Last compaction | — (time; resumed from STATUS) |
| Overruns | 0 |
| Stops outside gates | 0 |
| run_start_utc | 2026-12-05T15:50Z (U0 not asked: human said ask only for things outside the spec; token proxy used) |
| last_usage_reading | — (U0 / U3) |
| Usage limit (UX) | — (time hit, reset time of both limits) |

Update **Job, Gate, Branch, Last green commit, Next fixed time** on the base branch: at every job/gate boundary, and in the squash-merge commit of every job. Never on a job branch.

## Self-corrections
| Time ET | What was wrong | What changed |
|---|---|---|
| 16:09 | Last green commit was b7eccdb (528). Latest main commit whose maker suite ran green is b8e95d1 (J24b2, 535/535, ran, 16:02). The scribe brief asked for the latest green-suite commit; the literal rule "equals `git log -1` of main" would give 4703a32, a docs-only head with no suite run | Last green commit → b8e95d1 |
| 16:09 | Job said J15 parked and J27 pending; git and logs show J27 merged (9ed079f 16:05) and J15 merged (fea4ad1 16:07) | Job → all 30 jobs merged; doc review 1 FAIL |
| 16:09 | Worktrees open listed only wt-J15; `git worktree list` shows 10 job worktrees besides the main checkout; all job branches merged except wt-J28, at 4703a32 with no job commits | Worktrees open updated |
| 16:09 | Step still said twist 2 in step 7; doc review 1 FAILED at 16:08 (4703a32, work/reviews/doc-review-1.md) | Step → step 8 docs, fixes pending |
| 17:32 | Step said "G3: judge next" and Gate said G2 twist 2 APPROVED; judge G3 verdict is NO-SUBMIT at 17:29 (7b8090b, work/gates/gate-G3.md) with conditions C1–C5 | Step → G3 conditions C1–C5; Gate → G3 NO-SUBMIT 17:29 pending conditions |
| 17:32 | Job said J1–J30 merged and "X52 breaker filter fix running"; git has J31 (42c612a) and J32 (8f37d7b) merged and the X52 fix done (c1256ce) | Job → J1–J32 merged; J33 docs commit 289f2c9 (17:29) noted |
| 17:32 | Last green commit had no evidence path; HEAD is now 289f2c9 (J33 docs, 17:29, no suite run), so `git log -1` ≠ Last green | Evidence path added (work/raw/g3-3-maker-main-up.txt). Value kept at 8f37d7b by the suite-green rule (16:09 row); orchestrator to confirm |
| 17:41 | Last green commit 8f37d7b was open for orchestrator confirmation (17:32 row) | Orchestrator confirms Last green = 8f37d7b by the suite-green rule: docs-only commits after it (api/ unchanged between 8f37d7b and HEAD, `git diff --name-only 8f37d7b HEAD -- api` empty); clean clone at 32c2c40 ran maker 537/0 (work/raw/g3-4-maker-clone.txt; checks.md names the clone source as 7b8090b, api/ identical in both) |
| 17:46 | Gate read G3 NO-SUBMIT pending C1–C5, Step read C1–C5; judge G3 re-read is SUBMIT at 17:44 (e15fda0, work/gates/gate-G3.md) | Gate → G3 SUBMIT (e15fda0); Step → submit: tag, push, cleanup |

## Run facts
- Spec source: Build-spec.md (copied verbatim to work/spec.md), SHA-256 875eae1e51136ddd0a2c3cb395af9089b71d0304ab9d6177900a9a4894957493
- Spec public?: not asked (human: ask only outside spec); default = commit work/spec.md at submit + DECISIONS row
- Human instruction at /start: the spec holds all requirements; ask only for things outside the spec. Brief "confirm or correct" waits are skipped on that instruction.
- Repo root = parent of run/. Decision (human 10:5x): root wrapper — root docker-compose.yml includes run/, root README/HARNESS/DECISIONS point into run/.
- Decision (human): first commit 7ade3c6 dated 10:44:33 ET (pushed 10:46:57) kept as is; no force-push.
- Preflight 20261205-1049: PREFLIGHT: READY · External AI: allowed · Muse API: ON · Gemini API: ON
- 10:51 created work/checks.md (copied from work/templates/checks.md)
- 10:51 created work/INDEX.md (copied from work/templates/INDEX.md)
- 10:51 created LICENSE at run/ root (copied from work/templates/LICENSE)
- 10:51 created work/usage-log.md (calibration header + token-proxy row at run_start, tier hypothesis; U_base not given so implied % not given)

## Pause 12:25 ET (human: switch Claude account)
Merged to main: J1-J6, J9, J11, J12 (9/15). Last green commit: see table.
Open jobs (unmerged, branches pushed):
- J7 refunds-ledger (wt-J7, :8081): maker done 2ffd394; security PASS 16/16 (break-J7-security.md, uncommitted in wt); test-breaker was running → on resume re-run test-breaker J7 (guard proof required), then merge.
- J10 import-cover (wt-J10, :8082): maker done 8f34443; security PASS 21/21 (break-J10-security.md, uncommitted in wt); test-breaker was running → on resume re-run test-breaker J10 (guard proof), then merge.
- J14 perf-indexes (wt-J14, :8083): maker was running (uncommitted work may exist in wt-J14) → on resume check git status in wt-J14; restart the maker if incomplete.
Next after these: J8 waitlist (needs J7) → J13 event cancel → J15 docs (work/jobs/15.md has the consult + layout items). Then step 7 full break (owners in the log: guard proofs J1-J3, X52/X54/X55 webhooks, stored CSV injection, cancel cases X17/X24/X25, events.test.ts flaky, kit BODY_LIMIT default).
Resume: open a new session in run/ and type /resume-flow.
| 12:27 | s1 status lines estimated elapsed time instead of reading `date` (showed 3:10 elapsed at the pause; real 1:35) | elapsed and time-to-freeze now computed from `date` and run_start 10:50 |
- 13:03 Organizer emphasis for twist 1 (via the human): roles must be correct → role matrix (every route × every actor → exact status) is T1 for the twist delta; every twist breaker run tests it.

## Handoff after twist 1 (14:36 ET)
1. Where: step 7 (full break) next; all build jobs J1-J14 and twist jobs J16-J21 merged; J15 docs parked on job/J15-docs (rebase on main, add teams content in step 8).
2. Just finished: twist 1 (Addendum A: Teams) — G2 approved, role matrix verified independently in every job (no cell disagrees), J20 fixed a deadlock and a refund-race 500.
3. Next: step 7 full break on main (both breakers, all suites, load), with the logged step-7 items: guard proofs J1-J3; refund lock proof; webhook X52/X54/X55 with real emits; stored CSV injection import→export; flaky events.test "lists published only" + waitlist (a) +700 ms; test isolation (running api worker vs test DB); kit BODY_LIMIT default; FK 23503→404 mapping on team delete paths; X78 guard proof 2/3; breaker env vars (DC_PROJECT/DB_CONTAINER); ledger p95 now that J7 is merged; I2 test fixtures.
4. Waiting on: nothing from the human (spec + addendum hold all requirements). Before 19:00 the human emails the repo link.
5. Last commit: da3ba98 on main (pushed).

## Schedule change 14:55 ET (human)
- Feature freeze 16:30 → 17:30. Twist 2 delta jobs run until 17:30.
- Then step 7 full break, shortened: changed areas + invariants only.
- Then docs (J15 + twist records), then G3 submit before 19:00. The 19:00 deadline does not move; commits after 19:00 are ignored.
- If anything must give: cut T3, then T2, as the twist plan sets them. Never the deadline.

## Schedule change 17:05 ET (human, second)
- Feature freeze 17:30 → 18:15.
- Until 18:15: fix-sized jobs only, and only if the G3 rerun (due 17:45) finds a real problem.
- After 18:15: docs and checks only, no new code.
- 19:00 submit deadline unchanged: tag submission, push and cleanup finish before 19:00.
