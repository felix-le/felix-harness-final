# Harness

This app was written on the day by Claude Code agents. The harness — everything in `CLAUDE.md` and `.claude/` plus the shared breaker test helpers — was prepared before the event, as the rules allow. This page explains how it works and where it is weak.

> **TL;DR**
> - **Makers make** the app, one job at a time.
> - **Breakers break** it with black-box tests; they never read why the code was built that way.
> - **A judge approves** each gate by fixed written rules. No agent grades its own work.

## 1. The idea: makers make, breakers break

No agent grades its own work. The agents that build never test their own output, and the agents that test never read why the code was built that way.

```mermaid
flowchart LR
  spec[work/spec.md] --> reader --> planner --> AR[architect] -->|review| planner
  planner --> G1{judge G1}
  G1 --> maker
  maker -->|commit| TB[test-breaker]
  maker -->|commit| SB[security-breaker]
  TB -->|break report| maker
  SB -->|break report| maker
  maker --> docs[docs] --> DR[doc-reviewer] --> G3{judge G3}
  twist[twist] --> reader
```

| Agent | Side | Sees | Writes |
|---|---|---|---|
| orchestrator (main session) | coordinates | everything | `work/STATUS.md`, job files, logs, commits |
| reader | make | spec | `work/requirements.md` |
| planner | make | spec, requirements | `work/plan.md` |
| maker (new per job) | make | one job file, contract | app code, maker tests |
| architect | review | plan with reasoning, contract draft, CAPACITY §1–3; twist delta | `work/reviews/arch-review-G<n>.md` (advice only; the judge never reads it) |
| judge | approve | options without the reasoning column, rules | `work/gates/gate-G<n>.md` |
| test-breaker | break | spec, contract, running app | `breaker-tests/`, break reports |
| security-breaker | break | spec, contract, running app | `breaker-tests/security/`, break reports |
| doc-reviewer | break | repo (no chat-logs) | `work/reviews/doc-review-<n>.md` |

## 2. Flow and gates

Nine steps from spec to submission (`.claude/skills/flow/SKILL.md`). Three gates are decided by the judge using fixed written rules (`.claude/skills/flow/JUDGE-RULES.md`); only lines no rule covers go to the human (at most 3 per gate).

### G1 — design gate
Approves the contract, data model and job list, after the architect's review and the planner's revision. At most 5 blocking conditions; everything else becomes a Missed item with a named owner.

### G2 — twist gate
Approves the contract change caused by the mid-day twist. The architect reviews the delta first; only the affected parts are rebuilt and re-broken.

### G3 — submission gate
Submit only on evidence that actually ran: all breakers green, clean-machine `docker compose up` on port 8080 with no `.env`, capacity numbers measured. Check only — no fixing at G3.

Each job follows RED → GREEN → new failures only → commit. Jobs that touch auth, ownership, balances or concurrency also go through both breakers, including a **guard proof**: the breaker breaks the protected code in a temporary copy and confirms the test fails.

## 3. Evidence

Every check is a row in `work/checks.md` with its command, exit code and an evidence tier: `ran`, `read` or `hypothesis`. Every row in `docs/BEYOND-SPEC.md` points to a passing test. `work/` and `work/logs/` are kept unedited as the record of the build; raw chat logs are in `chat-logs/`.

## 4. What is enforced by the machine, and what is not

| Rule | Enforcement |
|---|---|
| Only breaker agents write `breaker-tests/` | PreToolUse hook reads `agent_type` (`.claude/hooks/guard-breaker-tests.py`); proven by `.claude/hooks/selftest.sh` (11/11) and end-to-end runs with real subagents on a copy of this harness (30/11–01/12): main session and `maker` blocked, `test-breaker` and `security-breaker` allowed |
| No reading `.env`, no force push, no `rm -rf` | `deny` rules in `.claude/settings.json`; `.env` in `.gitignore` and `/start` stops if `.env` is staged |
| No agent edits `.claude/settings.json` or `.claude/hooks/` | PreToolUse hook on `Write\|Edit\|MultiEdit`, all writers |
| Maker edits only the job's "Files allowed" | Orchestrator runs `git status --porcelain` before each maker-job commit; out-of-scope files block the commit |
| The orchestrator never edits app code | Written rule only |
| Breakers do not read design reasoning | Tool limits in agent files + written rule |
| Contract changes only at gates | Written rule + a DECISIONS or TWIST-LOG row for each change |

**Known limits, stated honestly:**
- The hook guards the Write and Edit tools only. A shell redirect (`echo > breaker-tests/x`) could still write there (the Bash hole).
- The post-breaker check `git diff --exit-code api/` (exit 0 in the docs job, ran) sees tracked changes in `api/` only. It does not see untracked new files or writes outside `api/`.
- We first tried a `deny` rule for `breaker-tests/`; it also blocked the breaker subagents, so we moved to the hook.
- The architect may use outside models (Muse, Gemini) only if the organizers allow it (default off). This run it was allowed (`work/STATUS.md`, preflight): Muse ran at G1; Gemini answered HTTP 402 at G1, so that part fell back to Opus, and it worked after the human fixed the account (11:41). Otherwise the architect is Opus, the same family as planner and judge.
- The token proxy's seed of about 0.57M tokens per usage point (44M / (100 - 23), `SKILL.md` section 8) is an uncalibrated hypothesis. It is an early warning between human usage readings, not a measured budget.
- Context is managed by automatic compaction; STATUS is committed at every job/gate boundary and a `SessionStart(compact)` hook re-injects the handoff. The orchestrator cannot measure its own context.
- Maker, planner and judge run on the same model family, so the judge can share the planner's blind spots. We reduce this by giving the judge options without reasoning. The judge is an internal gate, not an independent or blind scorer. A full dry-run of the rules before the event is still listed as open in `harness-files/RUNBOOK.md`, so we do not claim it.

## 4b. Defects found → fixed

Filled in step 8 from `work/breaks/break-*.md`; the doc-reviewer checks it.

| Defect | Found by (agent, job) | Fix job | Proving test |
|---|---|---|---|
| Deeply nested JSON body (10 KB) gave 500 `internal` (recursive NUL scan, then `structuredClone` in `validate.ts`, shared by every `parseBody` route) | test-breaker J2 (B1); security-breaker J11 (BRK-1) | fix commits 4094602 (J2) and 5e2f312 (J11) | `security/scaffold.test.ts` deep JSON; `security/webhooks.test.ts` depth 63 -> 201, 65 -> 400, 5000 -> 400, 30000 -> 413 |
| Check-in on a cancelled event's ticket returned the wrong error (spec wants 409 `ticket_void`) | test-breaker J9 (F1) | fix commit 9ca5d2e | J9 check-in tests, breaker re-run pass (`work/breaks/break-J9-test.md`) |
| Public `remaining` stayed above 0 while the waitlist was non-empty (invariant I12) | security-breaker J8 (F1, medium); test-breaker J8 | fix commit 13230bd | `breaker-tests/waitlist.test.ts` (b), 3 rounds polled every 5 ms, 0 bad reads |

Guard proofs run (breaker breaks the guard in a temporary copy, the test must go red): J4 org filter removed (1 red); J5 `FOR UPDATE` removed (60 sold on 50 units); J6 `status='pending'` removed from pay (7 red); J7 refund guard (PK still catches it, not proven by a failing test); J8 `onInventoryReleased` as no-op (16 of 20 red); J9 check-in; J10 import lock removed (42 issued on 30 units); J11 CGNAT block; J12 two proofs. Guard proofs for J1-J3 and J13 were not run at job time (see `work/logs/`). Twist 1 and twist 2 added proofs: J24b1, J25, J25b and step 7 (`work/raw/break-J24b1-guard.txt`, `break-J25-guardproof.txt`, `break-J25b-guardproof.txt`, `step7-proof-*.txt`); the refund-path row locks could not be proven black-box (DECISIONS M10-b). Draft; finalised at G3 in `FINAL-REPORT.md`.

### Twist runs (tier ran, raw output in `work/raw/`)

| Run | Result | Source |
|---|---|---|
| Maker suite on `b8e95d1` (twist 1 and 2 code) | 535/535 | orchestrator report |
| Step 7 short break, main stack | 687 pass, 12 skip; 2 files did not start (`fetch failed`, receiver stack missing) | `work/raw/step7-short-main.txt` |
| Step 7 small-hold stack (`ORDER_HOLD_SECONDS=2`) | 82/82 | `work/raw/step7-short-smallhold.txt` |
| Cross-feature ledger checks | 2/2 | `work/raw/step7-short-cross.txt` |
| Security short pass, twist 2 surfaces | 26/0, no findings | `work/raw/step7-short-sec.txt`, `work/breaks/break-step7-short-security.md` |

Breaker tests that read the database need `DC_PROJECT` (compose project name) and `WT_RUN` (path of the `run/` folder of that stack); see the README.

## 5. Where to look
| Question | File |
|---|---|
| What was decided and why | `docs/DECISIONS.md` |
| What we handled beyond the spec | `docs/BEYOND-SPEC.md` |
| What the twists changed (teams; promo, fees/tax, seats, transfers) | `docs/TWIST-LOG.md` |
| Locking and contention design | `docs/adr/0001-locking-and-contention.md` |
| Money rounding and ticket transfer design | `docs/adr/0002-money-rounding-and-ticket-transfer.md` |
| Which test covers which requirement | `docs/TRACEABILITY.md` |
| How long things took, how many defects breakers found | `docs/METRICS.md` |
| What load we assumed, how we sized for it, what we measured | `docs/CAPACITY.md` |
| Step-by-step record | `work/logs/`, `work/` |
