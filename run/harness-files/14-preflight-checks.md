# 14 — Checks that must run for real before a dry run

**In short:** these points cannot be fixed by documents alone. Each needs a real command, recorded output and a file path. Each row has an evidence tier per 05-verify.md §1.

**Event machine = this machine:** macOS 27.0.1, Node v24.21.0, Docker 29.8.2.

## 1. The list (ordered by impact)

| # | What to check | How | Where to fix if it fails | Result |
|---|---|---|---|---|
| 1 | Hook receives right `agent_type` = agent file name | Run real subagents on a copy of the generated harness | 13-enforcement.md §3 | TODO run-5 |
| 2 | `docker compose up` works from recipe | Build compose and Dockerfile from 08-stack-scaffold.md §2 with minimal `/health` server; fresh folder; `down -v` then `up` | 08-stack-scaffold.md §2 | TODO run-5 |
| 2b | A container really starts (`/preflight` 1b) | `docker run --rm hello-world` (or `docker run --rm node:22-alpine node -e "console.log('ok')"` if the machine has no network for the image pull); expect `Hello from Docker!` / `ok`, exit 0 | If it fails, preflight is FAIL not READY — daemon up, containers cannot start: start Docker Desktop / fix the driver | TODO run-5 |
| 3 | `test` service runs on the `app` DB | Run the `test` service | 08-stack-scaffold.md §2 | TODO run-5 |
| 4 | `test` service builds from `build` stage with `vitest` | `docker compose run --rm test` | 08-stack-scaffold.md §2 | TODO run-5 |
| 5 | ~~`node:22-alpine` has `wget`~~ | No longer needed: healthcheck uses `node` per 08-stack-scaffold.md §2 | — | Dropped |
| 6 | `node helpers.selftest.ts` runs | Run on the event machine | — | TODO run-5 |
| 7 | `bash .claude/hooks/selftest.sh` passes on the event machine | Run and record output | — | TODO run-5 |
| 8 | `/preflight` runs completely at 09:30 | Run `/preflight`; check 3 uses `node`; check 10 gives `SKIP` before 10:00 | 12-ops.md §2 | TODO run-5 |
| 9 | Type coercion off (representative number field) | Small test: `100.0` → 100; `"100"` and `1.5` → 400 | 09-security.md §3 | TODO run-5 |
| 10 | 1000 parallel requests from one Node process without socket limits | `parallel()` with 1000 requests | 10-load.md §0b | TODO run-5 |
| 11 | Subagent chat logs can be exported | `python3 tools/export-chat-logs.py --selftest` passes; a real export redacts keys | 11-docs-evidence.md §4 | TODO run-5 |
| 12 | `/start` through to G3 | Rehearsal run to G3 | 03-lifecycle.md §1 | TODO run-5 |
| 13 | `breaker-tests/` installs and runs Vitest | Rehearsal run; record breaker rounds and maker pass | 05-verify.md §5b | TODO run-5 |
| 14 | Usage-recorder and stops U0, U3 | Rehearsal run; check `work/usage-log.md` readings with reset times | 12-ops.md §4 | TODO run-5 |
| 15 | Two parallel makers through worktrees, port 8081 | Rehearsal run with parallel jobs, no conflicts | 02-agents.md §4 | TODO run-5 |
| 16 | G2 and twist | Rehearsal run with twist | 03-lifecycle.md §4 | TODO run-5 |
| 17 | `/start` through to G3 on generated harness | Rehearsal run to G3 with no nested `.git` | 03-lifecycle.md §1 | TODO run-5 |
| 18 | `/start`: repo + init commit prepared by Felix beforehand (verified, never created by `/start`), `.env` gate, harness commit on top of the init commit, `.env` never committed | Rehearsal in a prepared repo, stop after G1 + scaffold | 12-ops.md §2 | TODO run-5 |
| 19 | `/resume-flow` from session cut off mid-job | Kill session mid-job, new session `/resume-flow`; log starts with resumed marker and STATUS matches git | 12-ops.md §2 | TODO run-5 |
| 20 | Sealed twist + G2 + architect reviews delta | Rehearsal run with sealed twist | 03-lifecycle.md §4, 15-twist-plan.md §4 | TODO run-5 |
| 21 | Architect calls Muse for real once + Opus fallback | `bash tools/muse-review.sh --check` and one real call; remove key to test fallback | 02-agents.md §6 | TODO run-5 |
| 22 | Hook blocks writes to `.claude/settings.json` and `.claude/hooks/`; MultiEdit matcher | `selftest.sh` 11/11 + one real MultiEdit check in generated harness session | 13-enforcement.md §3 | TODO run-5 |
| 23 | Scaffold code builds green app | Rehearsal: scaffold job + framework kit (ids up to 15000 chars) | 08-stack-scaffold.md §4b | TODO run-5 |
| 24 | Core rules (tiers, pre-G3 checklist, clean machine on 8080, display, cleanup) | Generate harness and run a rehearsal | matching files | TODO run-5 |
| 25 | Sound + phone notification + ANSI colours per 16-progress-display.md §5 | Try once in Claude CLI session | 16-progress-display.md §5 | TODO run-5 |
| 26 | G1 with stop after G1 | Generate harness from harness-files; empty folder; stop after G1 | cards/INDEX.md, 02-agents.md §2, 03-lifecycle.md §1, 06-judge-rules.md §8 | TODO run-5 |
| 27 | G1 on second rehearsal spec | As #26 | as #26 | TODO run-5 |
| 28 | Vertical slice: job 1 scaffold + state/time job with overlap check | Continue #26 | 04-job-flow.md §2, 05-verify.md §5b, cards/C3-state-time.md | TODO run-5 |
| 29 | Compare G1 output with hidden-test hints | Manual review after run; harness must not read hints file | — | TODO run-5 |
| 30 | Practice spec fairness (roles, ownership, money/quantities across tables, paging + filters + sorting, 8–12 jobs) | Muse review of rehearsal spec before run | — | TODO run-5 |
| 31 | `beginning.html` + `ending.html` generated from real run files | Generate for run-5; check stats match agent frontmatter and every number links to source | 12-ops.md §2, 11-docs-evidence.md §6 | TODO run-5 (hypothesis) |
| 32 | Usage token proxy fires 70% rule between human readings | run-5: compare proxy estimate with end reading | 12-ops.md §4 | TODO run-5 (hypothesis) |
| 33 | Real MultiEdit block in-session | In generated harness session: main agent attempts write to `breaker-tests/` → blocked, exit 2 | 13-enforcement.md §3 | TODO run-5 (hypothesis) |
| 34 | Compaction hook injects 5-line handoff | Trigger compaction; check 5-line handoff injected | 02-agents.md §3b | TODO run-5 (hypothesis) |

## 2. Doc fixes that follow once results exist

- When items pass, link evidence in generated harness docs and 08-stack-scaffold.md §2.

## 3. Rehearsal (empty folder outside harness repo, replaces full practice run)

| Part | What | Stop when | Checks (#) |
|---|---|---|---|
| a. Event-day branch | Copy harness + `work/spec.md` + `.env` into the prepared repo → `/preflight` → `/start` | After G1 + green scaffold job | 18, 21, 23, `git status` does not show `.env` |
| b. Twist + G2 | Human opens sealed twist → reader → planner → architect → judge G2 → 1 maker → breakers on affected parts | `gate-G2.md` exists, `TWIST-LOG.md` has ≥ 1 row | 20 |
| c. Resume | Kill session mid-job → new session → `/resume-flow` | Log starts with resumed marker and job continues | 19 |
| d. Chat logs | Run `python3 tools/export-chat-logs.py` per 11-docs-evidence.md §4 | Files exist, no key/email/home path in `chat-logs/` | 11 |

**Fixed order: (a) → (d) → (b) → (c).** (a) and (d) block submission; (b) is scored; (c) is recovery per 04-job-flow.md §4. If not finished by cutoff, drop (c); #19 stays open. Part (a) also checks `/preflight` log file (#8) and `/start` refuses `.env`.

After rehearsal, human deletes draft repo by hand; results go in the table above and into the core (one-way loop).
