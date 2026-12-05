# Harness overview

_Static overview, written once by `tools/make-harness-page.py` at generation (same content as `harness.html`)._

## What this harness is

A Claude Code setup that builds one backend app from a spec given on the day, survives a mid-day twist, and submits it. The orchestrator (main session) only coordinates; specialised agents make, break, review and judge. Every job runs on its own branch, is attacked by breaker agents, and is merged only when green. Three gates (G1 design, G2 twist, G3 submit) are approved by the judge. Everything is generated from `harness-files/` (see `harness-files/RUNBOOK.md`).

The human pastes the `.env` keys, the spec (`/start`) and the twist (`/twist`), and answers `>>> NEED YOU` blocks.

## Flow of the day

```mermaid
flowchart LR
  S0["0 Preflight"]
  S1["1 Read spec"]
  S2["1b Capacity estimate"]
  S3["2 Analyse"]
  S4{{"3 Design + G1"}}
  S5["4 Scaffold"]
  S6["5 Build (loop)"]
  S7{{"6 Twist + G2"}}
  S8["7 Full break"]
  S9["8 Docs"]
  S10{{"9 G3"}}
  S0 --> S1
  S1 --> S2
  S2 --> S3
  S3 --> S4
  S4 --> S5
  S5 --> S6
  S6 --> S7
  S7 --> S8
  S8 --> S9
  S9 --> S10
  T(["/twist (any time)"]) -.-> S7
  S6 -.-> T
```

Twist branch: `/twist` → park the running job → twist-handler delta → architect → judge **G2** → planner delta jobs → normal job loop.

| Step | Target (ET) | Make | Break / approve | Output |
|---|---|---|---|---|
| 0 Preflight | 09:30 | — | — | `/preflight` passes; `External AI` decided (organizer gate D1, default not allowed) and written to STATUS |
| 1 Read spec | 10:00 | reader | — | `work/requirements.md`: R, A and **signals** for the cards |
| 1b Capacity estimate | 10:05–10:15 | planner | human (max 3 questions, 5-min default) | `docs/CAPACITY.md` §1–3 |
| 2 Analyse | 10:15 | planner: **select cards** (`cards/INDEX.md`) → write the **domain pack** | — | `work/plan.md` (card table, mapping table, decisions, job list with tiers), `work/domain/` (3 files) |
| 3 Design + **G1** | done by 10:45 | planner | **architect advises (10–15')** → planner revises → judge. **Not closed by 10:45 → skip the planner revision; judge conditions go straight into job files** | `work/reviews/arch-review-G1.md`, `work/gates/gate-G1.md`, `docs/CONTRACT.md`, `docs/DECISIONS.md` |
| 4 Scaffold | 10:45–11:15 | maker (job 1, always T1) | test-breaker: clean clone + fills the API profile `breaker-tests/routes.ts` | `docker compose up` works, `/health` 200 |
| 5 Build (loop) | 11:15–16:30 | maker per job, each on its own branch + worktree (§3a) | breakers by tier (§3) | one squash commit per job on `$BASE`, pushed |
| 6 Twist + **G2** | at a known time; the human types `/twist <text>` | twist-handler → planner → maker (`TWIST.md`) | architect on the delta (10') → judge (8'); re-break affected parts | `work/twist-delta-<n>.md`, `work/gates/gate-G2.md`, `docs/TWIST-LOG.md` |
| 7 Full break | 16:30–17:30 | maker fixes | both breakers, all suites, load. **Full-suite budget: max 2 full runs** (2nd only if the 1st fails); a failure passing in isolation is recorded once, no full re-run (`VERIFY.md` §6) | breaker suites green, CAPACITY §4 |
| 8 Docs | Round 1 17:00–17:30 · Round 2 17:30–18:15 (after code freeze) | maker (docs jobs, incl. **METRICS** and **TIMELINE**) | doc-reviewer (always writes `work/reviews/doc-review-<n>.md`; **max 2 rounds per run**) | After docs round 2, run `python3 tools/check-layout.py --phase step8` and record the row in `work/checks.md`. README (with the Mermaid process diagram + "Try it in 2 minutes" curl walkthrough + per-endpoint What/How in the API section), HARNESS, ADRs, METRICS, TIMELINE, `work/INDEX.md` (scribe). **Optional landing page:** at the start of Round 1 the orchestrator asks Felix once (`>>> NEED YOU: API is green. Make a static landing page in docs/ to test the backend via its endpoints? No backend changes.`); default **no** on no reply or time pressure. If yes, the docs maker writes one static `docs/landing.html` (endpoint list with What/How + copy-paste curl from CONTRACT/OpenAPI, **no new endpoints, no BE change, no live browser fetch unless the spec's CORS allows it — QUESTIONS Q1**); the doc-reviewer checks it against CONTRACT. Drop it if it threatens 18:15. Before doc-review round 2 the orchestrator runs `docker compose up -d` (port 8080 checked first) and the scribe records it in `checks.md` |
| 9 **G3** | 18:15–19:00 | — | you run the **pre-G3 checklist** (`JUDGE-RULES.md` §10) → judge + all 3 breakers. **Reuse the last green full run** only when `git diff --name-only <green-sha>` + `git status --porcelain` list nothing outside the allowlist (`docs/ work/ chat-logs/ README.md beginning.html ending.html harness.html .gitignore MANIFEST.sha256 BUILD-REPORT.md`; `<green-sha>` = `@<sha>` of the last green full-suite row; command + output = a `checks.md` row) (`VERIFY.md` §6) | tag `submission`. **Check only, no fixing.** Before the tag, after `make-ending.py` and the chat-log export, run `python3 tools/check-layout.py --phase submit`. A FAIL allows **one** docs-only fix job (files allowed: `docs/ work/ chat-logs/ README.md beginning.html ending.html`), then re-check. A second FAIL is a **degraded submission, not a passing one**: `work/gates/gate-G3.md` says `Verdict: NO-SUBMIT (layout)` + the failing lines, the README Live status says the same, `ending.html` is still generated, and the tag `submission` still goes on the last green commit (a known layout defect). Then a last doc sweep (read-only) and **cleanup** (§10) |

## Work sheet — what one job goes through

1. The planner writes one job file `work/jobs/<n>.md`: R ids, contract slice, files allowed, tests that must pass, tier.
2. Each job gets its own branch `job/J<n>-<slug>` and worktree; the orchestrator never edits app code.
3. A **new** maker writes the code; the **maker gate** (RED recorded, smoke `/health` 200, full suite green) must pass before any breaker runs.
4. Breakers attack by tier; failures go back to a new maker with the break report; breakers re-run on the failing area.
5. Same breaker failure 3 rounds → decision card (fix again / drop and record / escalate); never dropped for security or invariants.
6. Green → squash-merge to the base branch with STATUS, push, traceability row, one log line.

| Tier | Contains | Timebox | Breakers | Extra |
|---|---|---|---|---|
| **T1** | **Always:** the CONTRACT error order, error shape, validation 400, every framework case (`VERIFY.md` §5b), **job 1 (scaffold)**. **Plus** the "T1 items" of every selected card (C1 auth/ownership, C2 contention, C3 state/time) | 25' | test-breaker + security-breaker, full | guard proof, invariant queries, load group |
| **T2** | Secondary contract, capacity, load not tied to an invariant | 10' | **one combined breaker run** (below) | invariant queries |
| **T3** | README polish, cleanup, batchable docs | 10', batchable | re-run existing tests / doc-reviewer | — |

```
T1: new maker → RED → GREEN → new-failures-only → MAKER GATE → scope check → commit on job branch
    → test-breaker + security-breaker (with guard proof)
    → failures? NEW maker fixes with the break report → breakers re-run on the failing area only → commit on job branch
    → squash-merge to $BASE (+ STATUS) → push → BEYOND-SPEC row for each [IMPLIED] item, with its test
T2: new maker → RED → GREEN → new-failures-only → MAKER GATE → scope check → commit on job branch
    → one combined breaker run → squash-merge to $BASE (+ STATUS) → push
T3: new maker → GREEN → scope check → commit on job branch → re-run existing tests → squash-merge to $BASE (+ STATUS) → push
```

## Agents and their powers

| Agent | Model | Effort | Tools | Job |
|---|---|---|---|---|
| architect | opus | high | Read, Glob, Grep, Write, Bash(bash tools/muse-review.sh:*), Bash(bash tools/gemini-review.sh:*) | Reviews the architecture BEFORE the judge - the plan, contract draft, data model and CAPACITY §1-3 at G1, and the twist delta at G2. Finds contradictions, numbers without a source, and security/load risks in the design. Advises only; never approves. Writes only work/reviews/arch-review-G<n>.md. Timebox 10-15 minutes. |
| doc-reviewer | sonnet | default | Read, Glob, Grep, Write, Bash(curl:*), Bash(docker compose ps:*) | Reads the repo as a stranger judge and scores the documentation against a fixed checklist. Never reads chat logs or work/ reasoning. Use at step 8 (max 2 rounds per run) and at G3. |
| judge | sonnet | high | Read, Glob, Grep, Write | Approves or rejects each line at gates G1 (plan/contract), G2 (twist) and G3 (submit) using JUDGE-RULES.md, and escalates at most 3 lines to the human. Use at every gate. Writes only work/gates/gate-G<n>.md. |
| maker | sonnet | default | all | Writes code and tests for exactly one job from work/jobs/<n>.md. A NEW maker is started for every job and every fix. Never grades its own work beyond running its tests. |
| planner | sonnet | default | Read, Glob, Grep, Write | Builds the decision table, data model, invariants and job list from the spec and work/requirements.md. Use at step 1b (capacity estimate), steps 2-3 and after a twist. Writes only work/plan.md and docs/CAPACITY.md sections 1-3. |
| reader | sonnet | default | Read, Glob, Grep, Write | Turns the raw spec into numbered requirements (R1..Rn), ambiguities (A1..An) with default assumptions, and the card signals found in the spec. Use at step 1 and when a twist arrives. Read-only except work/requirements.md. |
| scribe | haiku | default | Read, Glob, Grep, Write, Edit, Bash(git log:*), Bash(git status:*), Bash(date:*), Bash(TZ=America/Toronto date:*), Bash(python3 tools/usage-report.py:*), Bash(python3 tools/export-chat-logs.py:*), Bash(python3 tools/check-layout.py:*) | Record keeper. Runs in the background and never blocks a job. Brings work/STATUS.md in line with git log, fixes the shape of work/checks.md rows, appends log / METRICS / TIMELINE rows from facts the orchestrator hands over, and records usage readings (U0, U3, UX). Never touches app code, never judges. |
| security-breaker | sonnet | default | Read, Glob, Grep, Write, Edit, Bash | Attacks the running app (auth, IDOR, injection, bad input, oversize bodies, info leaks) and records each attack as a test in breaker-tests/security/. Never edits app code. Use after each heavy job, after a twist, and at G3. |
| test-breaker | sonnet | default | Read, Glob, Grep, Write, Edit, Bash | Black-box tester. Writes and runs tests in breaker-tests/ against the running app for contract, edge cases, concurrency and invariants; does guard proofs and the clean-clone check. Also fills `idRouteMethods` and `contended` in the API profile. Never edits app code. Use after the scaffold, after each heavy job, after a twist, and at G3. |
| twist-handler | sonnet | default | Read, Glob, Grep, Write | Turns one twist text (work/twist-<n>.md) into one delta file work/twist-delta-<n>.md - what changes, what breaks, jobs to redo or add, cards. Maker side. Writes no code, approves nothing, never talks to the human. Use once per /twist, before the architect and the G2 judge. |

## Commands

| Command | What it does |
|---|---|
| `/flow-status` | Show where the flow is right now. Read-only; changes nothing. |
| `/preflight` | Check the machine is ready for the event. Run at 09:30. Read-only except its own log file; prints a fix for each failed item. |
| `/resume-flow` | Continue the flow in a new orchestrator session. Reads STATUS and git state, reports in 5 lines, then continues without asking. |
| `/speedup` | Trade scope for time when the day runs short. Human-only; asks once to confirm, then cuts non-essentials. Never cuts the spec, gates, green commit or push. |
| `/start` | Start the whole build from work/spec.md. Runs steps 1-9 of the flow without asking, except for judge escalations. Never creates a repo and never asks for one: Felix creates the repo and its init commit beforehand. |
| `/stop-to-submit` | Stop mid-day and submit what exists. Human-only; pauses all build work, writes a DONE / NOT DONE summary, runs the submit layout check, commits, pushes, tags submission. |
| `/twist` | The organisers' twist arrived. Usage - /twist <the twist text or a file path>. Saves Part 2 only, parks the running job, and runs the G2 path (twist-handler → architect → G2 judge → planner → delta jobs). Works at any moment of the run. |

## External AI reviewers

Default: **not allowed**. Muse (architect review) and Gemini (second reviewer at G1 / G2) are used only when the organizers allow third-party AI (organizer gate D1, settled at `/preflight`) **and** the key is present. Otherwise Opus reviews alone. Reviewers only advise; the judge decides. Keys stay in `.env`; no agent reads or prints them.

## Safety rules (enforced by the machine)

Blocked actions:

- `Read(**/.env)`
- `Read(**/.env.*)`
- `Read(**/*.pem)`
- `Read(**/*.key)`
- `Read(~/.ssh/**)`
- `Read(~/.config/gh/**)`
- `Bash(git push --force:*)`
- `Bash(git push -f:*)`
- `Bash(rm -rf:*)`
- `Bash(gh repo delete:*)`
- `Edit(.claude/settings.json)`
- `Edit(.claude/hooks/**)`

Hooks:

- `PreToolUse [Write|Edit|MultiEdit] → python3 "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-breaker-tests.py"`
- `SessionStart [compact] → python3 "$CLAUDE_PROJECT_DIR/.claude/hooks/compact-handoff.py"`

## Trigger cards

- **C1-identity** — C1 — Identity & access (always on)
- **C2-contention** — C2 — Contended resource
- **C3-state-time** — C3 — State & time
- **C4-collections** — C4 — Collections

## Where things live

- `CLAUDE.md` — orchestrator rules · `.claude/` agents, commands, hooks, skills
- `work/` — spec, plan, job files, gate decisions, `STATUS.md`
- `docs/` — contract, decisions, capacity, metrics, twist log · `work/logs/` step-log files
- `breaker-tests/` — attack kit · `tools/` reviewers, usage report, pages
- `harness.html` + `docs/HARNESS-OVERVIEW.md` — this overview · `beginning.html` (`/preflight`) · `ending.html` (after ALL DONE)
