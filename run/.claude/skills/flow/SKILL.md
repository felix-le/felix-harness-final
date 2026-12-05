---
name: flow
description: The hackathon build flow - 9 steps, 3 gates, trigger cards, job tiers T1/T2/T3, timeboxes, stop rules and what the human sees. Read it before every step of /start or /resume-flow.
---

# Flow (harness 2.0.0, generated from harness-files: works for any backend spec)

Other files in this folder: `cards/` (trigger cards C1–C4 + domain-pack templates), `VERIFY.md` (proof rules), `JUDGE-RULES.md` (gate rules), `SCAFFOLD.md` (stack recipe), `SECURITY.md`, `LOAD.md`, `DISPLAY.md` (what the human sees), `TWIST.md` (the twist plan: `/twist`, G2). Each rule lives in one file only.

## 1. Steps (times are ET)

| Step | Target | Make | Break / approve | Output |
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

Show progress the way `DISPLAY.md` says: status line at the end of every turn (with the step bar, the elapsed clock and the branch), star `DONE / NEXT` lines, `>>> NEED YOU:` and `>>> TWIST RECEIVED` blocks, warnings. Everything you print is in English, whatever language the human types.

## 2. Gates

- **Step 1b:** the planner drafts `docs/CAPACITY.md` §1–3 with a default for every input and at most 3 questions for the human. You show the questions with their defaults; wait for the human's reply (no timer auto-proceed); when the human replies, apply the chosen option or the defaults and mark them `default`.
- **Architect (before G1 and G2): one pass.** Run `architect` (Opus at G1; at G2 call it with a **Sonnet model override** — delta only). It writes `work/reviews/arch-review-G<n>.md`; the planner answers each point once at the END of that file and fixes the plan in the same run, sending **diffs only** (never the full CONTRACT again). The judge never sees that file (D2). Timebox 10–15' (G2: 10'); over time → go on to the judge and log it. Any Muse failure → the architect reviews with the gate's model (Opus at G1, Sonnet at G2) and logs `architect: fallback <model>`.
- **G1:** card selection (C1 mode + reasons), domain pack `work/domain/`, mapping table (every R and A → invariant or T1 item), decision table, contract, data model, job list with **tiers T1/T2/T3**, parallel pairs, `docs/CAPACITY.md` §1–3 — one pass. **At most 5 blocking conditions**; every other finding goes to Missed with an owner; then **one** planner run handles all conditions, owners and CAPACITY fixes. Target: G1 done ≤ 20' after the planner's draft.
- **G2:** the twist delta `work/twist-delta-<n>.md` (`TWIST.md` §3, `JUDGE-RULES.md` §9b).
- **G3:** submit only on `ran` evidence; pre-G3 checklist done; clean machine (true `git clone`, port 8080, no `.env`) passes; `docs/CAPACITY.md` §4 measured.
- At each gate: run `judge` (it never reads `work/reviews/arch-review-*`), copy approved lines to `docs/DECISIONS.md`, show the human only `ESCALATE` lines (max 3) in a `>>> NEED YOU:` block with each default. Wait for the human's reply (no timer auto-proceed: the orchestrator cannot wake itself); then use the chosen option or the default and record it. Escalation ids carry the gate: `G1-E1`, `G3-E1`.
- **Missed lines and conditions need an owner.** Right after each gate, the planner turns every `## Missed` line and every judge condition into either a test in a named job / breaker run or an accepted-risk row in `docs/DECISIONS.md`. The next gate checks it.

## 3. Job tiers and job rhythm

Tier = importance, set per R clause in `docs/TRACEABILITY.md`; a job takes the **highest** tier of its clauses. The planner sets tiers, the judge approves them at G1.

| Tier | Contains | Timebox | Breakers | Extra |
|---|---|---|---|---|
| **T1** | **Always:** the CONTRACT error order, error shape, validation 400, every framework case (`VERIFY.md` §5b), **job 1 (scaffold)**. **Plus** the "T1 items" of every selected card (C1 auth/ownership, C2 contention, C3 state/time) | 25' | test-breaker + security-breaker, full | guard proof, invariant queries, load group |
| **T2** | Secondary contract, capacity, load not tied to an invariant | 10' | **one combined breaker run** (below) | invariant queries |
| **T3** | README polish, cleanup, batchable docs | 10', batchable | re-run existing tests / doc-reviewer | — |

T1 floor items can never be lowered. **Prerequisite jobs of a T1 job are T1.** Out of time → cut T3, then T2. **Never cut T1.** On an early stop (cutting T3/T2) before a twist, any job the kept jobs depend on (tables, users, migrations) is added automatically with a one-line reason in the log; no escalation.

For each job, write `work/jobs/<n>.md` (R ids, contract slice, files allowed, tests that must pass, **affected existing tests** found by `grep` on the files it touches, tier), then:

```
T1: new maker → RED → GREEN → new-failures-only → MAKER GATE → scope check → commit on job branch
    → test-breaker + security-breaker (with guard proof)
    → failures? NEW maker fixes with the break report → breakers re-run on the failing area only → commit on job branch
    → squash-merge to $BASE (+ STATUS) → push → BEYOND-SPEC row for each [IMPLIED] item, with its test
T2: new maker → RED → GREEN → new-failures-only → MAKER GATE → scope check → commit on job branch
    → one combined breaker run → squash-merge to $BASE (+ STATUS) → push
T3: new maker → GREEN → scope check → commit on job branch → re-run existing tests → squash-merge to $BASE (+ STATUS) → push
```

- **Maker gate (before any breaker runs).** The maker's ≤ 10-line report must show, or the job goes back to the maker: (1) the **RED** result recorded in `work/checks.md`; (2) a **smoke run** in the job's worktree app folder: `API_PORT=<job port> docker compose -p j<n> up --build -d` → `GET http://localhost:<job port>/health` 200; (3) the full suite green, including the **affected existing tests** listed in the job file. Run-4a: 3 of 7 maker runs were fix jobs.
- **Combined breaker run (T2 only).** One breaker agent (`test-breaker`) runs the contract tests **and** the whole security attack list, without using the CONTRACT to skip attack cases, and still writes **two files**: `work/breaks/break-<job>-test.md` and `work/breaks/break-<job>-security.md`. T1 jobs (and their prerequisites) always get two separate breakers.

- **Scope check before every maker-job commit (D5).** The maker never commits; you do, inside the job's worktree. Run `git status --porcelain` there and compare with the job's "Files allowed". **Whitelist** (files you and the scribe write, committed on `$BASE`): `work/`, `work/logs/`, `docs/TRACEABILITY.md`, `docs/METRICS.md`, `docs/TIMELINE.md`. Any other file → do not commit, record it in `docs/HARNESS.md` limits, start a fix job.
- **STATUS is committed on `$BASE`** (Job, Gate, Last green commit, Next fixed time) in the job's squash-merge commit, and at every job/gate boundary (§3b). Never on a job branch. Run-3: the G3 judge rejected twice because STATUS was stale.
- After every breaker run: `git diff --exit-code api/`. Non-zero → `git checkout -- api/`, record it in `docs/HARNESS.md` limits, re-run the breaker.
- **Empty or placeholder reply:** the work counts as done **only if** its result file exists, is not empty, has no placeholder or TODO, `git status` shows the expected files, and the smoke / tests pass. Otherwise run the agent again (new agent); never count it as a pass.
- After each job: `docs/TRACEABILITY.md`, a log line, the star `DONE / NEXT` line and the status line (`DISPLAY.md`).
- Timeboxes stay 25' / 10'. Real jobs took 3–12' in the 1203 practice run, but its spec was smaller.

### 3a. Branches — one branch + worktree per job

`$BASE` is always green; never work on `$BASE` only (Felix 02/12).
- **Your main checkout stays on `$BASE`** (event day `main`). You never run `git checkout` / `git switch` there. Shared records (`work/STATUS.md`, `work/checks.md`, `work/logs/`, `docs/METRICS.md`, `docs/TIMELINE.md`, gate files) are committed **on `$BASE` only**.
- **Base branch:** `$BASE` = STATUS `Base branch` (always `main`). Every git command below uses `$BASE`, never a literal `main`.
- Each job: `git worktree add "$WT" -b job/J<n>-<slug> "$BASE"` (cut from local `$BASE` HEAD; check `git -C "$WT" rev-parse HEAD` equals `git rev-parse "$BASE"`). Put the worktree **outside** the repo folder: `WT=$(git rev-parse --show-toplevel)/../wt-J<n>`; the app inside it is `$WT/$(git rev-parse --show-prefix)` (empty prefix). with its own compose project (`-p j<n>`) and port (`API_PORT=8081`; `8082` for the second job of a pair). The maker and the breakers work against that worktree's app. The job branch holds only the job's "Files allowed" plus its job file and break files.
- After each maker commit: `git -C "$WT" push -u origin job/J<n>-<slug>` (backup).
- **Merge** only after the maker gate and the breakers are green: from the main checkout, `git merge --squash job/J<n>-<slug>`, message `<type>: <R-id> <subject>` with a body listing the job branch's commit subjects (`git log --format=%s "$BASE"..job/J<n>-<slug>`), then `git push origin "$BASE"`, `docker compose -p j<n> down`, `git worktree remove "$WT"`. `Last green commit` = `$BASE` HEAD. (In this file, "main" in prose means `$BASE`.)
- **Before every commit** run `git branch --show-current` in that folder: the main checkout must say `$BASE`, a worktree its `job/…`. Wrong → no commit.
- **Show the branch:** the status line has `br <branch>` (the running job's branch, or `$BASE`), and the DONE line says `merged job/J<n>-<slug> → <base>` (`DISPLAY.md`).
- **Parallel pair** (max 2 makers, only jobs the judge approved as file-independent): two branches + two worktrees from the same `$BASE` HEAD. Breakers run sequentially after both committed, each against its own worktree app, **before** that job merges. Merge one after the other; if `$BASE` moved, rebase the second branch and re-break the affected area only.
- Guard proofs: a proof worktree cut from the job branch. Clean-clone tests and the step-7 full break test `$BASE` HEAD only. The `submission` tag goes on `$BASE` only.
- **Twist:** a parked job keeps its branch and worktree unmerged (recorded in STATUS); delta jobs are new `job/J<m>-twist<n>-<slug>` branches off `$BASE` (`TWIST.md`).

### 3b. Keep your context small (usage is the top risk)

Run-4a: the orchestrator used 55% of all tokens, almost all cache reads.
- Pass agents **paths and a 5-line handoff**; never paste or `cat` a large file into a prompt. Agent prompt = job-file path + named sections + line ranges (`file:line` excerpts), at most 2 paths, never "read the whole core"; the scribe checks this in the log.
- Never re-read a file you wrote; append facts and let the `scribe` tidy records.
- Read only the ≤ 10-line reply of each agent (longer → back to the agent). Open a detailed file only when a decision needs it.
- **Write STATUS and commit it on `$BASE` at every job/gate boundary** (and before parking for a twist); `work/jobs/<n>.md` on disk already holds mid-job state, so a compaction never loses it.
- Records are kept by the `scribe` (Haiku), **asynchronously**: start it in the background with the facts (times, numbers, ids); never wait for it before the next job. **The scribe owns all record writes** (STATUS, log, `checks.md` shape, METRICS, TIMELINE, TWIST-LOG, usage-log, `work/INDEX.md`, README Live status); you send one-line facts and commit, and never read `work/breaks/break-*.md` or `checks.md` in full — verdict line only. It keeps STATUS in line with `git log`, checks every `checks.md` row has 8 pipes **and the right column order**, appends log / METRICS / TIMELINE / usage rows, and runs the **token proxy** (`usage-report.py`) at every job/gate boundary (§8).
- **Per-agent soft caps:** maker 600k tokens/job, breaker pair 800k/job — measured per agent type with `usage-report.py --since <job_start>`; tier `ran` only when one job of that type ran in the window, otherwise boundary total ÷ jobs running, tier `hypothesis` (the script cannot attribute parallel jobs). Over cap → split the job or escalate; record the over-cap in `checks.md`.

### 3c. Context: automatic compaction

You cannot run `/compact` and cannot measure your context. Rely on **automatic compaction** (the human keeps auto-compact ON in `/config`; `/preflight` item 11 reminds them).
- State is always on disk: STATUS committed on `$BASE` at every job/gate boundary (§3b).
- After a compaction, the `SessionStart` hook (matcher `compact`) injects the 5-line handoff from STATUS and the last log line. If it lands in the middle of a job: re-issue that job's file path and resume from STATUS and `git log`; never trust the summary alone.
- Fallback **only if the flow stops after a compaction**: a `>>> NEED YOU` block "1. type /compact · 2. type continue".
- After G2, always switch to a new orchestrator session (write STATUS → the human opens a new session → `/resume-flow`).

## 4. Fixed times

| Time | Rule |
|---|---|
| 10:45 | G1 deadline |
| 16:30 | Feature freeze: fixes only |
| 17:30 | No new T1 job |
| 18:15 | Docs commits only. The last code fix must land before this. G3 is a check: if G3 fails, submit the last green commit |
| 19:00 | Stop pushing |

## 5. Stop rules (the only reasons to stop between gates)

| Trigger | Action |
|---|---|
| Timebox over | Stop the job, record it. Split it or give it to a new maker with the failure context. Second overrun → escalate. Warn at 80% (`DISPLAY.md`) |
| Running short on time | The human types `/speedup` (`.claude/commands/speedup.md`): it asks once to confirm, then cuts non-essentials — T3 scope first, then T2. never cut: the spec's acceptance criteria, any gate verdict, the final green commit, the push. Record the cut list + new finish in STATUS and DECISIONS |
| Same breaker failure 3 rounds (T1 cap; T2 max 2 rounds; T3 no new rounds) | Decision card (A fix again / B drop the behaviour and record it / C escalate). Judge picks, except security or invariant issues → escalate. **B is never allowed for security or invariant work of a done R** |
| New package needed | In the approved list → judge. Outside → escalate |
| Maker test vs breaker test conflict | `docs/CONTRACT.md` decides. If silent, the judge decides and updates the contract |
| Agent API error or network | Retry twice, then escalate |
| No new log line for 10' | Warn (`DISPLAY.md`); check the running agent is alive; dead → start it again (max 2 times) |
| Context compaction | §3c |
| Right after G2 | Write STATUS, tell the human to open a new session and run `/resume-flow` |
| Usage limit near / hit | **60%** of the 5-hour limit → warn. **70%** → architect drops to Sonnet (planner and judge already run Sonnet); breakers run one after another. Between human readings the **token proxy** decides (§8): implied ≥70% acts as a 70% reading. (2) Still out: commit, write STATUS + a `UX` entry (time hit, reset time of **both** limits), wait, new session → `/resume-flow` (UX entry first on resume, §8). Fixed times never move |
| Muse / Gemini API error | The architect skips that reviewer; both failed → reviews with Opus and logs `architect: fallback Opus` |
| Edit needed in `.claude/settings.json` or `.claude/hooks/` | A hook blocks every agent. Write STATUS and stop; the human edits it, then `/resume-flow` |

## 6. Twist

The whole twist plan is in `TWIST.md`. In short: the twist comes at a known time; the human types `/twist <text>` (`.claude/commands/twist.md`); you save it to `work/twist-<n>.md`, print `>>> TWIST RECEIVED`, park the running job (finish it if under 10' remain, else leave its job branch unmerged), run `twist-handler` → architect (one pass) → G2 judge → planner (job files) → delta jobs → breakers on the affected parts only → `docs/TWIST-LOG.md` → new session. The twist wins over the old contract. Before the expected time: keep a usage reserve and do not start a job whose timebox ends after the expected twist time, unless it is T3 or docs (`TWIST.md` §2). Freeze rule: twist T1 jobs may start until 17:30; after that, fix-sized jobs only (Felix 02/12).

## 6b. Finished early

If the build is done before 16:30 (all fixed times still hold):
1. **Break deeper:** run all of `work/domain/attack-cases.md` and the framework kit (`VERIFY.md` §5b); add cases for items with no test yet. One log line per round.
2. **Docs:** CAPACITY §4 fully measured, ADRs, HARNESS, README, TIMELINE.
3. **Stop.** No features beyond the spec, no optimisation without a measured number.

## 7. Records

- `work/STATUS.md`: every field in `work/templates/STATUS.md`. It must match `git log`.
- **Every time you write comes from `TZ=America/Toronto date '+%H:%M'`.** Never type a time by hand.
- `work/logs/YYYYMMDD-HHMM_2.0.0_s<n>.md` (ET, n = orchestrator session number): append-only, one line per step with time, result and a link to its evidence file.
- `work/checks.md`: one row per check, **7 columns in order** (`VERIFY.md` §7). Before every gate, count the `|` in every row (8) and fix bad rows. Every command the judge relies on (`git diff`, `git status`, clean clone, package list) is a row: the judge has no shell.
- Raw Vitest output of step 7 and G3 runs goes to `work/raw/<check>.txt`.
- Test commands always use `--build`; breakers on a clean clone set `COMPOSE_PROJECT` and a matching `API_URL` (`VERIFY.md` §6).
- Evidence produced outside the harness counts as `ran` only if saved to a file.
- Chat logs: before submitting, the scribe runs `python3 tools/export-chat-logs.py` — it copies `~/.claude/projects/<project dir>/<session>.jsonl` and `<session>/subagents/*.jsonl` (+ `.meta.json`) into `chat-logs/`, writes one `.md` per session, redacts keys/tokens/`.env` values/emails/home paths, and fails with file:line on leftovers. It also writes `chat-logs/all-dialogue.md` and `chat-logs/session-index.md` (dialogue: Felix verbatim, Claude one-line summary per turn; main sessions only, in the run window).

## 8. Usage readings

The human is asked for usage **twice per run**: at the start (U0, after `/start` §0, before step 1; its UTC time is the run start) and at the end (U3, after G3). A limit hit (UX) is recorded too.

**Token proxy (mandatory, between readings):** at **every job/gate boundary** the scribe runs `python3 tools/usage-report.py . --since <base_utc>` and appends one proxy row to `work/usage-log.md` (tokens since the baseline + implied 5h % = U_base% + tokens_since_base / tokens_per_point; `tokens_per_point` seed ≈ 0.57M = 44M / (100 − 23), hypothesis; baseline resets at the UX resume; calibration in the file header). Implied ≥70% → act as if 70% was read (§5). **On resume after a limit hit, the UX entry is written FIRST** (time hit = last log line / session timestamp before the stop, resume time from `date`; both reset times via one `>>> NEED YOU`; tokens at hit from the script; then reset the proxy baseline) before any job restarts. U3 refused → the scribe records the proxy estimate instead of "not given" alone.

A due reading never interrupts a running job. At each reading:
1. Commit and push what is done. Fixed times do **not** move.
2. Print a `>>> NEED YOU:` block: `USAGE <id>. Type two numbers in this order: 5h% week% (example: 36 60).` End your turn. Wait for the human (no 5-minute default here).
3. Start the `scribe` with: reading id, real time (ET and UTC), `run_start_utc`, and the human's text unchanged. At U3 also run `python3 tools/usage-report.py . --since <run_start_utc>` first and pass its output.
4. The scribe echoes "5h = X%, week = Y%". If a value went **down** with no reset time given, ask the human once to confirm. At U0 also ask whether another session used the same account.

## 10. Event-day ops and cleanup

- 09:30 `/preflight` writes `work/logs/<YYYYMMDD-HHMM>_preflight.md` with `External AI`, `Muse API`, `Gemini API`. The human settles the organizer gate (D1): not allowed or no answer → `External AI: not allowed`, Opus reviews alone.
- `.env` (holds `MUSE_AI_API`) is copied by hand. Before the first commit, `git status` must not show `.env`; never read or print it.
- The repo and its init commit are made by the human beforehand; `/start` never creates a repo. Only the human makes it public. Before every push, print the current GitHub account (`gh auth status`) so the human sees who is pushing — any account works. Push the job branch after each maker commit and `$BASE` after each merge. Tag `submission` on the last commit that passed G3. No push after 19:00.
- **Cleanup** after G3 (or when the human stops the run): **step 0 — final state in the repo first:** the scribe writes the final README Live status (`ALL DONE · G3 <verdict> · tag <tag> · last commit <sha>`) + the TIMELINE G3 row, runs `python3 tools/export-chat-logs.py` (check `chat-logs/all-dialogue.md` and `chat-logs/session-index.md` are present), and you commit it. Before the final push, run the export again. Then: `docker compose ls` → `docker compose -p <name> down` for every stack of this folder (keep volumes); `git worktree list` → remove temporary worktrees; delete merged remote `job/*` branches (`git push origin --delete job/…`); one log line listing what was stopped. Never delete anything in `work/` or `work/logs/`.
