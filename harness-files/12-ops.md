# 12 — Operations on the day

**In short:** what the human does during the day, the three commands (`/preflight`, `/start`, `/resume-flow`), incidents, submission, cleanup. What appears in the terminal: `16-progress-display.md`.

## 1. The human's jobs

| When | Job |
|---|---|
| Day before | Pull images, warm the npm cache, log in to Claude Code and `gh`, have the harness folder ready, have a hotspot as backup (Q59, Q60) |
| Day before / morning | **Copy `.env` by hand** (it holds `MUSE_AI_API`) into the event folder. After `/start`, **before the first commit**, check `git status` does not show `.env` (the submitted repo is public and so are the chat-logs) |
| 09:30 | Type `/preflight`. Read the `Muse API` / `Gemini API` lines and settle the organizer gate (D1): not allowed or no answer → `External AI: not allowed`, both OFF even with keys. `/preflight` then writes `beginning.html` (`harness.html` is static, written at generation). Record the start usage (5-hour and weekly percentages) |
| 10:00 | Have the spec text or file path ready, type `/start` (intake saves it verbatim to `work/spec.md`, §2) |
| All day | Stay near the machine (Q69). Answer only judge escalations and `>>> NEED YOU` blocks. **Type only in the `main` window**, never in a subagent window (`16-progress-display.md §6`) |
| End of run | Record the end usage (second and last reading) |

## 2. Commands

| Command | What it does |
|---|---|
| `/preflight` | `mkdir -p work/logs`, then writes one result per check (`PASS / FAIL / SKIP`) and the `Muse API: ON/OFF` line to `work/logs/<YYYYMMDD-HHMM>_preflight.md` (time from `date`). Changes nothing else (F7). Checks: `bash tools/muse-review.sh --check` (exit 0/1, prints `Muse API: ON/OFF`, never the key); Docker running; images cached; `gh` logged in **and the active account is `felix-le` (personal, not the company account)**; Node ≥ 22.18; Python; hook selftest (11 cases); harness files (including `.gitignore`); port 8080 free (checked with `node`); spec (SKIP before 10:00). Also prints the `/autocompact` value to set. Any FAIL prints the **exact fix** (Q149, Q150). When the result is READY, print one extra optional line: `Optional: see the steps and the team → beginning.html · or just type /start` (never when NOT READY; `/start` never waits for the page). `beginning.html` is generated per run before `/start` from the harness files of that run (agent front matter, steps, stop point), never by the orchestrator during the run. Example: port 8080 busy → name the container holding it and give `docker compose -p <name> down`. |
| `/start` | Spec intake first, then steps 1-9. (1) Ask: `Paste spec text or file path`. Text → save verbatim to `work/spec.md`; path → copy bytes verbatim (no reformat/trim). Record source+SHA in STATUS. Ask once, with QUESTIONS Part A: `May work/spec.md be public?` Record the answer in STATUS; `no` → append `work/spec.md` to `.gitignore` before the first `work/` commit (scribe records the refusal in `docs/DECISIONS.md`); no answer by submission time → commit `work/spec.md`, scribe records the row at submit. (2) Reader → `work/requirements.md`. (3) Orchestrator 1-page brief + `>>> NEED YOU: confirm or correct`. Wait for the human's reply — the orchestrator cannot wake itself after 5 minutes, so it never auto-proceeds; if the human later replies or the wait is noted, record `| <HH:MM ET> | /start brief confirmation timed out (5') | Proceeded with brief default to G1 |` in STATUS/DECISIONS only after a human reply. (4) Continue from G1 per `03-lifecycle.md §1`. Intake ≤10'. Non-product text → NEED YOU, do not save. Check: `work/spec.md`+SHA+brief confirmed. **Before the intake (repo setup):** Felix creates the repo and its init commit beforehand and generates the harness into it before `claude` is opened. `/start` NEVER creates a repo, NEVER runs `git init`, and NEVER asks for a repo link: it verifies the folder is inside a git repo with an init commit and a remote (the repo can belong to anyone, not only felix-le), and prints the current GitHub account (`gh api user --jq .login`) so the human sees who is pushing — any account works, it does not have to be felix-le, so a judge can run the harness on their machine — then commits the harness on top of the init commit. A private repo is made public only by the human before submitting (§5). Before the harness commit: `test -f .gitignore && git check-ignore -q .env` must exit 0 and `git diff --cached --name-only` must not list `.env`, else stop and print the fix. Commit the harness, create the first log (copy the `/preflight` summary into the `s1` log and STATUS), record the **expected twist time** in STATUS (asked once). The elapsed clock starts at `0:00`. After the harness commit and before the first job, the scribe creates the record files: copy from templates (never hand-write) `work/checks.md`, `work/INDEX.md`, and `LICENSE` at the repo root (from `work/templates/LICENSE`); create `work/usage-log.md` with the calibration header (no template for it). Each creation is one line in STATUS (see `/start` step 4c). |
| `/resume-flow` | Reads STATUS, checks `git status`, gives a short report, then continues without asking (Q144). **After a usage-limit hit, the first action is the `UX` entry** (§4) before any job restarts |
| `/twist <text>` | Handles a twist at any moment (`15-twist-plan.md`) |
| `/flow-status` | Read-only: prints where the flow is (`16-progress-display.md §3`) |

These commands live in `.claude/commands/` (Q165).

## 3. The main session

- Runs as the CLI in a terminal (Q141).
- Permission mode `acceptEdits`, plus an allow list for `docker`, `npm`, `git`, `gh` (Q64).
- Writes STATUS at every job/gate boundary (and before parking for a twist); `work/jobs/<n>.md` holds mid-job state (Q142).
- **Context:** automatic compaction, not a manual stop. Set the threshold with `/autocompact` (printed at preflight). After a compaction the 5-line handoff is re-injected and the run resumes from STATUS and git (`03-lifecycle.md §2b`). A new session opens after the delta jobs merge, not right after G2 (`15-twist-plan.md §3` step 9).
- Only subagents and worktrees. No parallel desktop sessions (Q146).
- Notifications to the human (on screen, sound, phone): `16-progress-display.md` (Q68 moved there).
- **Keep the orchestrator's context small:** it reads only the short replies (≤ 10 lines; longer ones go back), never re-reads large files, and hands records to the scribe. **The scribe owns all record writes** (STATUS, log, `checks.md` shape, METRICS, TIMELINE, TWIST-LOG, usage-log, `work/INDEX.md`, README Live status); the orchestrator sends one-line facts and commits, and never reads `work/breaks/break-*.md` or `checks.md` in full — verdict line only (02-agents.md §3b).

## 4. Incidents

| Incident | Action |
|---|---|
| Recording usage (U0–U3) | A `>>> NEED YOU` block asks for `5h% week%` in that order (e.g. `36 60`). The usage-recorder (scribe) **echoes back** "5h = 36%, week = 60%". If a value went **down** from the previous reading with no reset time given, ask once to confirm. At U0 also ask whether another session shares the account. Labels must match reality (U2 = after G2, or 16:30 when there is no twist). |
| Usage near or at the limit | **60%** → warn. **70%** → architect drops to Sonnet (planner and judge already run Sonnet); breakers run one after another (Q147). **Between human readings, the token proxy decides — mandatory**: at **every job/gate boundary** the **scribe** runs `tools/usage-report.py` and appends one proxy row to `work/usage-log.md` (tokens since U0 + implied 5h %). Implied 5h % = U_base% + tokens_since_base / tokens_per_point. Calibration (`usage-log.md` header): `tokens_per_point = tokens_U0_to_hit / (100 − U0_that_run)`; seed from the 2026-12-03 practice run ≈ 44M / (100 − 23) ≈ 0.57M tokens per point (hypothesis — replace with measured values at the first real hit). Baseline `(U_base%, base_utc)` starts at `(U0%, run_start_utc)` and **resets at the UX resume** to `(post-reset 5h% — 0 if not given, reset_utc)`, so the proxy never stays above 100% after a reset; `usage-report.py --since <base_utc>`. If the implied % is ≥70%, act as if 70% was read — do not wait for a human reading. Human readings are asked only at a job boundary, never mid-job, and on the event day still only twice (start and end). Still out → commit, write STATUS and a `UX` entry (time hit and reset time of **both** limits), wait for the reset, new session → `/resume-flow`. **On resume after a limit hit, the FIRST action is the `UX` entry** (time hit = the last log line / session timestamp before the stop — `date` at resume gives the **resume** time, recorded separately; both reset times via one `>>> NEED YOU`; tokens at hit from `usage-report.py`; then reset the proxy baseline) before any job restarts. If U3 is refused, the scribe records the token-proxy estimate instead of "not given" alone. Each usage reading records the reset time of both limits. |
| Muse / Gemini API error | The architect skips that reviewer (both failed → Opus) and the flow continues (`07-stop-rules.md`) |
| `.claude/settings.json` or `.claude/hooks/` need a change (e.g. a guard-proof command was denied) | The hook blocks every agent (F2, `13-enforcement.md §3`). Claude writes STATUS and stops; **you** edit it in another terminal, then open a new session → `/resume-flow` |
| Agent API error | Retry twice, then escalate (Q148) |
| Machine or Docker failure | Push after every job. **Run state lives in git; the DB does not survive a restart. Any restart of the machine, the daemon, or the DB service triggers a re-provision + a preflight re-run before any job resumes.** Re-provision — compose mode: `docker compose up -d db`, wait for health, then run migrations (`api/migrations/*.sql` in order). Reserve `docker compose down -v` for a corrupt volume only, with an explicit warning — it destroys data unconditionally and must never be the default recovery step. Native mode: recreate each database (`createdb app`, `createdb app_j<n>` as needed) and run migrations. Record the exact commands used in `work/logs/*_preflight.md`. A recovery command list also exists (Q30) |
| Spec has images, PDFs or links | The reader reads them all. If it cannot, escalate (Q65) |
| Spec needs something outside the stack | The spec wins: add a service to compose (Q66) |

## 5. Submission

- **Push:** before every `git push`, print the current GitHub account (`gh auth status`) so the human sees who is pushing — any account works, it does not have to be felix-le.
- **Event day:** Felix creates the repo (public, or private and switched to public by him before submitting) and its init commit beforehand; `/start` never creates a repo and never asks for one (Luma: public repo, runs with `docker compose up`, includes the harness files and the chat-logs). Before every push: check there is no `.env`, key or token in the repo or the chat logs. Push after every job (Q55).
- **Chat logs** are exported to `chat-logs/` with `python3 tools/export-chat-logs.py` before submitting (Luma requires them).
- The final commit that passed G3 gets the tag `submission` (Q159).
- No pushes after 19:00. Treat it as the organizers cloning after 19:00 (Q160). (See `00-event.md §7`; the organizer gate is set at 09:30.)

## 6. Cleanup after the run (after G3, or when the run stops midway)

0. **Final state in the repo first (scribe):** update the README Live status to final (`ALL DONE · G3 <verdict> · tag <tag> · last commit <sha>`) and the TIMELINE G3 row, run `python3 tools/export-chat-logs.py` (chat-log export), then commit. Before the final push, run the export again. Completion must be visible in the repo, not only in the terminal (16-progress-display.md §1 #8).
1. `docker compose ls` → for each stack of this folder: `docker compose -p <name> down` (keep volumes; no `-v` unless the human asks).
2. `git worktree list` → remove temporary worktrees of makers and guard proofs (`git worktree remove`).
3. Write one log line "cleanup done" with the list of what was stopped. Never delete anything in `work/` or `work/logs/`.
