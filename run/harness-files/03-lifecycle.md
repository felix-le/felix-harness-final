# 03 — The 9-hour lifecycle

**In short:** 9 steps, 3 gates (G1 approves the design, G2 approves the twist, G3 approves the submission) and fixed times. The human follows progress as described in 16-progress-display.md.

## 1. Steps

| Step | Time (target) | Make | Break / approve | Output |
|---|---|---|---|---|
| 0. Preflight | 09:30 | — | — | `/preflight` passes (12-ops.md §2), records the start usage (5h% and week%) and the `/autocompact` value to set. `/start` never creates a repo and never asks for one: Felix creates the repo and its init commit beforehand. The elapsed clock starts at `0:00` |
| 1. Read the spec | 10:00 | reader | — | `work/requirements.md` (R, A, **card signals**) |
| 1b. Capacity estimate | 10:05 – 10:15 | planner | human (max 3 questions, default after 5') | `docs/CAPACITY.md` §1–3 |
| 2. Analyse | 10:15 | planner: **select cards** (cards/INDEX.md §1) → write the **domain pack** | — | `work/plan.md` (card table, mapping table), `work/domain/` (contract decisions, invariants, attack cases) |
| 3. Design + **G1** | by 10:45 at the latest (Q1); **target ≤ 20' after the planner's draft**. **Overrun consequence:** G1 not closed by 10:45 → skip the planner revision; judge conditions go straight into job files | planner | **architect, one pass (10–15')** → planner answers once → judge | `work/reviews/arch-review-G1.md`, `docs/CONTRACT.md`, `docs/DECISIONS.md` |
| 4. Scaffold | 10:45 – 11:15 | maker | test-breaker (clean clone) | compose runs, `/health` OK |
| 5. Build (loop per job) | 11:15 – 16:30 | maker | breakers by tier T1/T2/T3 (04-job-flow.md §2) | one branch per job; one squash commit per job on `main`, pushed (04-job-flow.md §1) |
| 6. Twist + **G2** | when it comes (a known time) | `/twist` → twist-handler → planner → maker (15-twist-plan.md §3) | architect on the delta → judge; re-break affected parts | `docs/TWIST-LOG.md`, `work/reviews/arch-review-G2.md` |
| 7. Full break | 16:30 – 17:30 | maker fixes | both breakers. **Full-suite budget: max 2 full runs** (2nd only if the 1st fails); a failure that passes in isolation is recorded once and does not trigger a full re-run (05-verify.md §6) | `breaker-tests/` green |
| 8. Docs | Round 1: 17:00 – 17:30 (skeleton) · Round 2: 17:30 – 18:15 (final pass after code freeze) | maker; scribe writes `work/INDEX.md`; **orchestrator starts the app** (`docker compose up -d`, port 8080 checked first) before doc-review round 2, scribe records the `checks.md` row | doc-reviewer | README, ADRs, HARNESS, METRICS, TIMELINE, cost of the run, `work/INDEX.md`. After docs round 2, run `python3 tools/check-layout.py --phase step8` and record the row in `work/checks.md` |
| 9. Final gate **G3** | 18:15 – 19:00 | — | the orchestrator runs the **pre-G3 checklist** → judge, all 3 breakers. **G3 reuses the last green full run** only when `git diff --name-only <green-sha>` (committed **and** working tree) plus `git status --porcelain` list nothing outside `docs/ work/ chat-logs/ README.md beginning.html ending.html harness.html .gitignore MANIFEST.sha256 BUILD-REPORT.md`; `<green-sha>` = the `@<short-sha>` at the end of the most recent green full-suite row's Check cell in `checks.md`; the command and its output are a `checks.md` row. Anything else changed → re-run (05-verify.md §6) | tag `submission`. **Check only, no fixing.** Before the tag, after `make-ending.py` and the chat-log export, run `python3 tools/check-layout.py --phase submit`. A FAIL allows **one** docs-only fix job (files allowed: `docs/ work/ chat-logs/ README.md beginning.html ending.html`), then re-check. A second FAIL is a **degraded submission, not a passing one**: `work/gates/gate-G3.md` says `Verdict: NO-SUBMIT (layout)` + the failing lines, the README Live status says the same, `ending.html` is still generated, and the tag `submission` still goes on the last green commit. After SUBMIT: the doc-reviewer does a last read-only sweep of numbers and escalation ids (fixes by a maker, docs only), then **cleanup** (12-ops.md §6) |

**Early stop:** if a run stops before step 9, steps 7–9 and G3 are recorded as NOT RUN, `docs/CAPACITY.md` §4 numbers from before a twist are marked stale, and chat-log export still runs at cleanup.

**Timeboxes are not shortened:** the real spec is larger. Spare time on the day follows §6. **The real constraint is usage, not time** — see 12-ops.md §4.

## 2. The three gates

| Gate | The judge approves | The human |
|---|---|---|
| **G1** | (After one architect pass and one planner revision.) **Card selection and domain pack `work/domain/`**, decision table, CONTRACT, data model, job list with tiers, parallel pairs, `docs/CAPACITY.md` §1–3 (one pass, Q3). **At most 5 blocking conditions**; every other finding goes to Missed with an owner (06-judge-rules.md §8). Then **one** planner run handles all conditions, owners and CAPACITY fixes | answers only escalated lines (max 3, Q17) |
| **G2** | The contract delta caused by the twist | same |
| **G3** | All breakers pass (`ran` evidence only, Q113), clean machine passes, `docs/CAPACITY.md` §4 measured | same |

No answer within 5 minutes → the default is used and recorded in DECISIONS (Q4).

## 2b. Context: automatic compaction (replaces the manual `/compact` stop)

Rules:

- **Rely on automatic compaction.** `/preflight` prints the `/autocompact <tokens>` value to set (12-ops.md §2).
- **State is always on disk:** the orchestrator writes STATUS and commits **at every job/gate boundary** (and before parking for a twist); `work/jobs/<n>.md` on disk holds mid-job state (02-agents.md §3b).
- **After compaction** a `SessionStart` hook with matcher `compact` injects the 5-line handoff from STATUS (13-enforcement.md §3). If compaction lands in the middle of a job, the orchestrator re-issues that job's file path and resumes from STATUS and `git log`; it never trusts the summary alone.
- **Fallback only if the flow stops after a compaction:** a `>>> NEED YOU` block with two numbered steps: "1. type /compact · 2. type continue".
- **New session after the delta jobs merge**, not right after G2. The 5-line handoff is written at that point (15-twist-plan.md §3).

## 3. Fixed times

| Time | Rule |
|---|---|
| 10:45 | G1 deadline. Not closed by then → skip the planner revision; judge conditions go straight into job files (step 3) |
| 16:30 | **Feature freeze**: fixes only (Q5) |
| 17:30 | No new T1 job (Q119) |
| 18:15 | Docs commits only. The last code fix must land before this. G3 is a check, not a fix round: if G3 fails, submit the last green commit (Q7) |
| 19:00 | Time is up, no more pushes (Q160) |

## 4. Twist (Q21–Q23)

The full twist plan is 15-twist-plan.md §1: the `/twist` command, the `twist-handler` agent, what to do by arrival time, the twist catalogue and the usage budget. Two rules stay here because they are about the day, not the twist:

- Docs round 1 only builds the skeleton. Round 2 runs after 17:30, once code is frozen, so the docs match the submitted code.
- Open validations (automatic compaction, the 10' park rule, steps 7–9 and G3) — see 15-twist-plan.md §10.

## 5. Out of time (Q27)

The planner ranks R from G1. Out of time → drop the lowest-ranked R: cut T3, then T2. **Never** drop the security or invariant work of an R already built (never cut T1).

**Prerequisite jobs on an early stop** (a vertical slice, or cutting T3/T2 when short of time): any job the kept jobs depend on (tables, users, migrations) is added automatically with a one-line reason in the log; no escalation needed. This rule applies **before a twist only**.

## 6. Finished early (K8)

If the build is done before 16:30 (every fixed time in §3 still holds):

1. **Break deeper:** run all of `work/domain/attack-cases.md` and the framework kit (05-verify.md §5b); add cases for items with no test yet. One log line per round.
2. **Docs:** CAPACITY §4 fully measured, ADRs, HARNESS, README.
3. **Stop.** No features beyond the spec, no optimisation without a measured number.

Check the usage limit before each extra round (12-ops.md §4). Near the limit, stop where you are.
