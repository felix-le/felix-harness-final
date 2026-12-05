# Harness: agent setup and file map

Gatehouse was written by Claude Code agents under a fixed flow: makers write code and tests for one job at a time, separate breakers attack the running app, and a judge approves each gate by written rules. No agent grades its own work. The harness (agent configs, `CLAUDE.md`, skills, hooks, general tools) was prepared before the event, as the rules allow; everything specific to Gatehouse was written on the day.

## Agent setup

| Agent | Side | Job |
|---|---|---|
| orchestrator (main session) | coordinates | Reads `work/spec.md`, keeps `work/STATUS.md`, writes job files, calls the other agents, commits. Never edits app code. |
| reader | make | Spec to requirements R1..R145, ambiguities A1..A40, card signals (`work/requirements.md`) |
| planner | make | Cards, decision table, data model, invariants, capacity estimate, job list with tiers T1/T2/T3 (`work/plan.md`, `work/domain/`) |
| architect | review | Reviews the G1 design before the judge. Used Muse and Gemini as advisers (see limits below); advice only. Writes `work/reviews/arch-review-G<n>.md` |
| judge | approve | Approves gates G1, G2, G3 by `JUDGE-RULES.md`; escalates at most 3 lines per gate to the human. Writes `work/gates/` |
| maker (a new one per job) | make | Code and tests for exactly one job file, RED then GREEN, in its own git worktree and branch `job/J<n>-<slug>` |
| test-breaker | break | Black-box contract, edge, concurrency and invariant tests in `breaker-tests/`; guard proofs |
| security-breaker | break | Attacks the running app (auth, IDOR, injection, oversize, leaks, SSRF); tests in `breaker-tests/security/` |
| doc-reviewer | break | Reads the repo as a stranger judge and scores the docs (never reads chat logs) |
| twist-handler | make | Turns a mid-day twist text into a delta file for gate G2 (no twist arrived in this run's records at the time of writing) |
| scribe | record | Keeps STATUS in line with git, `checks.md` shape, log, METRICS and TIMELINE rows, usage readings |

Rules in force (full text in `run/CLAUDE.md`): makers make and breakers break; the spec wins; every claim carries a tier `ran`, `read` or `hypothesis`; one branch and worktree per job, squash-merged to `main` only after its breakers pass; integers stay integers; owner filters in every query; contended changes atomic; parameterised SQL only; contract changes only at gates.

## Where the harness files live

| Path | What it holds |
|---|---|
| `run/CLAUDE.md` | Orchestrator rules, roles, layout, commands |
| `run/.claude/agents/` | One file per agent above (tools and instructions) |
| `run/.claude/skills/flow/` | `SKILL.md` (flow, gates, stop rules), `JUDGE-RULES.md`, `SCAFFOLD.md` (approved stack), trigger cards |
| `run/.claude/hooks/`, `run/.claude/settings.json` | PreToolUse hooks: only breakers write `breaker-tests/`; nobody edits the hooks or settings; deny rules for `.env`, force push, `rm -rf` |
| `run/.claude/commands/` | Slash commands (`/start`, `/resume-flow`, `/twist`, `/stop-to-submit`, ...) |
| `run/tools/` | `check-layout.py`, `usage-report.py`, `muse-review.sh`, `gemini-review.sh`, doc generators |
| `harness-files/` | The pre-event harness source: principles, lifecycle, job flow, verify, judge rules, security, generator `generate.py` |
| `run/work/` | Flow records of this run: spec, requirements, plan, jobs, gates, checks, breaks, logs, reviews |
| `run/docs/HARNESS.md`, `run/docs/HARNESS-OVERVIEW.md` | Longer harness write-up with the flow diagram, defects found and fixed |

## Flow and gates

Nine steps from spec to submission. Three gates: G1 approves the contract, data model and job list (it was approved conditionally with five conditions, all applied); G2 approves the contract change from a twist; G3 approves submission on evidence that ran (breakers green, clean-clone `docker compose up`, capacity measured).

Each job: job file, RED (tests fail on an assertion), GREEN, full suite with no new failures, maker gate (RED row, smoke on `/api/health`, scope check by `git status --porcelain`), then both breakers including a guard proof on risky jobs, then squash-merge. Jobs run in parallel pairs only where their files are disjoint.

## Known limits

- **Bash hole.** The hook that protects `breaker-tests/` guards the Write and Edit tools only. A shell redirect could still write there. We first tried a `deny` rule; it also blocked the breaker subagents, so we moved to the hook.
- **The scope check is partial.** The post-breaker `git diff --exit-code api/` sees tracked changes in `api/` only. It does not see untracked new files or writes outside `api/`.
- **The token proxy is an early warning.** The seed of about 0.57M tokens per usage point (44M / (100 - 23)) is an uncalibrated hypothesis, not a measured budget. This run the human was not asked for a usage reading at the start; the proxy was used.
- **The judge is an internal gate.** It is not an independent or blind scorer: maker, planner and judge share a model family and can share blind spots. We reduce this by giving the judge options without the planner's reasoning.
- **External AI.** Muse and Gemini are off by default and were allowed this run (`work/STATUS.md`: preflight "External AI: allowed"). At G1 Muse ran and Gemini answered HTTP 402; the architect fell back to Opus for that part. Gemini worked after the human fixed the account (11:41) and both ran in the harness-review consult at 12:16.
- **Process deviations, recorded in `run/work/logs/`.** J4 code was written before its tests (RED recorded afterwards); J11 breakers ran in parallel with J4 breakers; guard proofs for J1-J3 were not run at job time; one merge script continued past a failed commit and cut a worktree from an older `main` (the worktree was recreated).
- **Context.** Managed by automatic compaction; STATUS is committed at each job and gate boundary and a hook re-injects the handoff. The run was paused once for an account switch and resumed from STATUS.
