# 04 — The rhythm of one job

**In short:** one job = one R, a new maker, a maker gate, then breakers as deep as the job's tier. Short of time: cut T3, then T2, never T1.

## 1. What a job is

- A job covers **one R**. On its job branch: one commit per job, plus a commit for each breaker fix (Q15). On `main`: one squash commit per job (§1b).
- The orchestrator writes `work/jobs/<n>.md` before calling the maker (02-agents.md §3), including **the existing tests the job may affect** (grep the files it touches).
- The maker edits only the listed files. Anything out of scope is reported; the orchestrator makes a separate job (Q10).

## 1b. Branches — one branch per job (worktree model)

- Never work on `main` only. The human always sees the branch in the status line (16-progress-display.md §1).
- `main` is always green. Main checkout stays on `main`. Code work happens on `job/J<n>-<slug>` cut from `main` HEAD, each job in its own worktree (`git worktree add`) with its own compose project and port. Merge to `main` only after maker gate + breakers green for that job, then `git push`. `Last green commit` in STATUS = `main` HEAD.
- Orchestrator owns git: creates worktree+branch, scope check `git status --porcelain` vs Files allowed (§3), commits on branch, runs breakers on branch, then from main checkout `git merge --squash job/...` with message `<type>: <R-id> <subject>` (§4) plus body listing job-branch subjects (`git log --format=%s main..job/...`), pushes `main`. One squash commit per job on `main`; fix commits stay on job branch but remain visible in squash body. Push job branch after maker commit (`git push -u origin job/...`) as machine-failure backup; delete remote job branches at cleanup (12-ops.md §6).
- Shared records (`work/STATUS.md`, `work/checks.md`, `work/logs/`, `docs/METRICS.md`, `docs/TIMELINE.md`, gate files) commit on `main` only, never on job branches — no split of code/records merge conflicts.
- Parallel pair (02-agents.md §4, file-independent only): two branches + two worktrees from same `main` HEAD, check `git -C <worktree> log -1` equals base. Breakers run sequentially after both committed. Merge sequentially; if `main` moved, merge `main` into the second job branch (never rebase: it needs a force push), re-run its full maker suite, then re-break the affected area only.
- Guard proofs / clean clone: proof worktree cut from job branch; clean-clone and step-7 full break test `main` HEAD only.
- Twist park: no `wip/` branch. Parked job worktree/branch stays unmerged, recorded in STATUS. Delta jobs are new `job/J<m>-twist<n>-<slug>` off `main`. Parked branch resumes only via a named delta job, never silent merge.
- `submission` tag on `main` only (12-ops.md §5).
- Enforcement: no new hook/settings deny. Hook blocks only Write/Edit/MultiEdit and `deny` would block orchestrator too. Enforce by words + machine check: orchestrator runs `git branch --show-current` before every commit; wrong branch → no commit. Scribe verifies branch vs STATUS in background.

## 2. Job tiers: T1 / T2 / T3

**In short:** what the hidden tests surely check, or what touches security or contended data → done most carefully (T1). Secondary work → faster (T2). Polish → batched and fast (T3).

Why: the old light / heavy label measured effort, not importance.

**Tiers are set per R clause, not per job.** The planner tags every R clause in `docs/TRACEABILITY.md`; a job takes the **highest** tier of its clauses. The judge approves tiers at G1 (06-judge-rules.md §8).

| Tier | Contains | Timebox | Breakers | Extra checks |
|---|---|---|---|---|
| **T1 Critical** | **Always:** the error order fixed in CONTRACT, the error shape, validation 400, every framework case (05-verify.md §5b); **job 1 (scaffold) is always T1**; **prerequisite jobs of a T1 job are T1**. **Plus** the "T1 items" of every selected card (cards/INDEX.md): auth and ownership (C1), contended resources (C2), state and time (C3) | 25' | test-breaker + security-breaker, full, separate runs | guard proof, invariant queries, load group |
| **T2 Normal** | Secondary contract, capacity, load behaviour not tied to an invariant | 10' | **one combined breaker run** (see §3) | invariant queries |
| **T3 Polish** | README polish, cleanup, batchable docs | 10', batchable | re-run existing tests / doc-reviewer | none |

- **Measure job:** a T2 job with no maker work (capacity or load measurement only) runs as a breaker-only job: no job branch, no maker gate; its output is `docs/CAPACITY.md` §4 and records on `main`.
- **The T1 floor can never be lowered**, even when an item looks simple. Example: a money transfer is T1 through card C2.
- The architect never reviews single jobs (only G1 and G2). Models do not change by tier.
- Timeboxes stay 25' / 10'.
- **Two makers in parallel:** breakers run sequentially after both committed (02-agents.md §4). The cap of 2 parallel makers is hard: the judge may not approve 3; a third approved job runs after one of the pair merges.
- Breaker caps: T1 max 3 rounds then decision card (07-stop-rules.md §8); T2 max 2; T3 0 new. T2 still writes two files `break-<job>-test.md` + `break-<job>-security.md`.
- Batching: orchestrator does git+merge+STATUS+push+usage in one turn; usage-report only at boundaries. Scribe async never blocks.

## 3. Steps

```
T1:     maker RED → maker GREEN → new failures only → MAKER GATE → commit on job branch
        → test-breaker + security-breaker (with guard proof)
        → defect? → NEW maker fixes → breakers re-run on the failing area only → pass → commit on job branch → squash-merge to main (+ STATUS) → push
        → BEYOND-SPEC row for each [IMPLIED] item
T2:     maker RED → GREEN → new failures only → MAKER GATE → commit on job branch
        → one combined breaker run → squash-merge to main (+ STATUS) → push
T3:     maker → GREEN → commit on job branch → re-run existing tests → squash-merge to main (+ STATUS) → push
```

Details of each step: 05-verify.md.

**Maker gate (before any breaker runs).** The maker's report must show, or the job goes back to the maker:
1. the **RED** result (new tests failed on an assertion) recorded in `checks.md`;
2. a **smoke run**: `docker compose up --build -d` → `/health` 200 (catches image and runtime errors the test container hides);
3. the full suite green, including **the affected existing tests** listed in the job file.

**Future-route breaker tests.** Breaker test files are named for the job that owns the route (`contract-J<n>.test.ts`). A failure in a test whose route belongs to a later job does not block the current merge; it is listed in that later job's file as must-pass, and that job cannot merge while it fails.

**Combined breaker run (T2 only).** One breaker agent runs both the contract tests and the security attack list, but still writes **two files** (`work/breaks/break-<job>-test.md`, `work/breaks/break-<job>-security.md`), and its security phase runs the whole attack list without using the CONTRACT to skip cases. T1 jobs, including their prerequisites, always use two separate breakers.

**Scope check before every maker commit (D5).** The maker never commits; the orchestrator does. Before committing it runs `git status --porcelain` (which also shows new untracked files) and compares with the job's "Files allowed". **Whitelist** (files the orchestrator and scribe write): `work/`, `work/logs/`, `docs/TRACEABILITY.md`, `docs/METRICS.md`, `docs/TIMELINE.md`. This check applies only to maker-job commits. A file outside the list → no commit, a row in `docs/HARNESS.md` limits, a new fix job. Parallel makers: checked inside their worktree before merging.

**Scope check — mandatory, with a `checks.md` row (Fix A, md-only).** Before every maker commit, in the job worktree, the orchestrator runs both `git status --porcelain` and `git diff --name-only <main-HEAD-sha>` (the `main` HEAD the job was cut from), and compares both lists with the job's "Files allowed" plus the whitelist above. Untracked files count: `git status --porcelain` shows them, so a new file outside the list fails the check the same way a modified file does. A file outside the list → no commit, restore the violating file, record one `checks.md` row for the check (Command = the two git commands, Exit = 1, Pass / Fail = Fail, Tier = `ran`), and open a new fix job. A PASS row must exist in `checks.md` before the commit; a commit without that row is a harness defect, recorded in `docs/HARNESS.md` limits.

## 4. After every job

- After every breaker run the orchestrator runs, in the job worktree, `git diff --exit-code api/` **and** a breaker scope check: `git status --porcelain` plus `git diff --name-only <maker-commit-sha>` (the maker commit on the job branch, just before the breaker ran), compared with the breaker allowlist — `breaker-tests/`, `work/breaks/break-*.md`, `docs/CAPACITY.md` only. Any change in `api/`, `tests/`, `.claude/`, or `.env`, or any other file outside the allowlist, means the breaker edited something it must not touch (including a Bash write the hook in 13-enforcement.md §3 cannot see): restore the violating files (`git checkout -- <path>` for tracked files, `git clean -fd <path>` for untracked files under `api/`), record it in `docs/HARNESS.md` limits plus one `checks.md` row for the check (Command = the git commands above, Exit = 1, Pass / Fail = Fail, Tier = `ran`), re-run the breaker (new agent), and do not merge. A PASS row must exist in `checks.md` before the merge; a merge without that row is a harness defect. **Fix A is detection, not prevention:** the hook still does not block a Bash write in real time; this check catches it by git after the run and before any merge — provided the orchestrator runs it. If the orchestrator skips the check, the gap remains.
- **Empty or placeholder reply from an agent:** the work counts as done **only if** its result file exists, is not empty, contains no placeholder or TODO, `git status` shows the expected files, and the smoke / tests pass. Otherwise run the agent again (new agent); never count it as a pass.
- `work/STATUS.md` fields Job, Gate, Last green commit, Next fixed time are updated **on `main`, in the squash-merge commit of the job** (never on a job branch, §1b). The scribe checks STATUS against `git log` in the background.
- `docs/TRACEABILITY.md`: R → code file → test (Q133).
- Commit message: `<type>: <R-id> <subject>`, e.g. `feat: R4 booking with overlap check` (Q56).
- Print the `*** DONE` line with the elapsed time and `NEXT` (16-progress-display.md §1).

## 5. Job order

The planner proposes the order. It changes only with the judge's approval (Q2).
