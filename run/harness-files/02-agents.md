# 02 — The agent team

**In short:** who does what, what each agent may see, and which files it writes. Makers never grade themselves; breakers never fix code; the judge only approves and only reads files.

## 1. Roles

The file name of an agent never changes (the hook and its selftest depend on `test-breaker` and `security-breaker`). The **display name** is what the terminal, logs and docs show.

| Agent file | Display name | Side | Job | Sees | Writes | Steps |
|---|---|---|---|---|---|---|
| (main session) | Flow Orchestrator | coordinate | Calls agents, moves gates, commits. Writes no code | everything, but reads only short replies | commits (records are written by the scribe) | 1–9 |
| **maker** (new for every job) | Job Builder | make | Code and tests for exactly one job | `work/jobs/<n>.md`, CONTRACT, the files it may edit | code, tests, `checks.md` rows | 4–8 |
| **reader** | Spec Reader | make | Spec → R1..Rn, A1..An (each with a default assumption), the **signals** for the trigger cards (`cards/INDEX.md §1`), and the **QUESTIONS Part B answers** (`QUESTIONS.md`), each pointing to a spec line | raw spec | `work/requirements.md` | 1, 6 |
| **planner** | Solution Planner | make | Card selection, **QUESTIONS override table** (every Part B override → DECISIONS entry + proving test), domain pack, decision table (2 options per A), data model, invariants, job list with **tiers T1/T2/T3** per R clause (`04-job-flow.md §2`), a map from **every** CHECK / FK / UNIQUE / EXCLUDE name to an error code, R ranking | spec, requirements | `work/plan.md`, `docs/CAPACITY.md` §1–3, **domain pack `work/domain/`** (3 files) | 1b, 2, 3, 6 |
| **architect** | Design Reviewer | advise | Reviews the design **before the judge**: plan, draft CONTRACT, data model, CAPACITY §1–3 (G1) and the twist delta (G2). Finds contradictions, numbers without a source, security and load risks. **Advises only, never approves. One pass per gate** | spec, requirements, plan (with its reasoning column), draft CONTRACT, CAPACITY §1–3, SCAFFOLD | `work/reviews/arch-review-G<n>.md` | 3, 6 |
| **judge** | Gate Judge | approve | Approves / rejects / escalates each line by `06-judge-rules.md` | options, rules, draft CONTRACT, data model, job list (**not** the reasoning column), `checks.md` | `work/gates/gate-G<n>.md` | G1, G2, G3 |
| **test-breaker** | Contract Breaker | break | Black-box tests: contract, edge cases, concurrency, invariants, guard proof, clean clone, real load | spec, CONTRACT, CAPACITY §1, app | `breaker-tests/`, `work/breaks/break-<job>-<n>.md`, `docs/CAPACITY.md` §4 | 4–7, 9 |
| **security-breaker** | Security Attacker | break | Attacks the app: auth, IDOR, injection, dirty input, oversize bodies | spec, app | `breaker-tests/security/`, `work/breaks/break-…` | 5–7, 9 |
| **doc-reviewer** | Docs Reviewer | break | Reads the repo as a stranger judge, scores the checklist | repo (not the chat) | `work/reviews/doc-review-<n>.md` — **always a file**; a log line is not evidence | 8, 9 |
| **twist-handler** | Twist Handler | make | Turns one `/twist` text into one delta file: what changes, what breaks, jobs to redo, cards. No code, no approval, no human contact (`15-twist-plan.md §4`). Sonnet, 8' | twist text, CONTRACT, plan, requirements, `work/domain/`, cards | `work/twist-delta-<n>.md` | 6 |
| **scribe** (replaces usage-recorder) | Scribe | record | Record keeping, **asynchronous and never blocking a job**: owns all record writes — brings STATUS in line with `git log`, checks every `checks.md` row has 8 pipes **and the right column order** and fixes its shape, appends log lines and METRICS / TIMELINE / usage rows from facts the orchestrator hands over, runs the token proxy (`usage-report.py`) at every job/gate boundary, keeps the README Live status current, writes `work/INDEX.md` at step 8 | STATUS, `checks.md`, logs, `git log` | `work/STATUS.md`, `work/checks.md` (shape only), `work/logs/`, `docs/METRICS.md`, `docs/TIMELINE.md`, `work/usage-log.md`, `docs/TWIST-LOG.md`, `work/INDEX.md` (step 8), `README.md` (Live status block only) | all |

Character cards for the team (fun stats taken from the real config) are in `beginning.html` / `ending.html` (see `12-ops.md §2`), tab "Team". They cost nothing on the day.

## 2. Tools and models (Q107, Q108)

| Agent | Model | Tools |
|---|---|---|
| architect (G1 only) | Opus, high | Read/Glob/Grep, Write work/ only; architect Bash only `tools/muse-review.sh:*` |
| reader, planner (all steps), judge (all gates), architect at G2 (Sonnet model override, delta only), maker, test-breaker, security-breaker, twist-handler, doc-reviewer | Sonnet | maker all tools; breakers Read/Write/Bash; twist-handler no Bash one file; doc-reviewer Read/Glob/Grep + Write `work/reviews/doc-review-*.md` + `Bash(curl:*)`, `Bash(docker compose ps:*)` |
| scribe | Haiku | Read/Glob/Grep/Write/Edit (owned record files only) + Bash `git log`, `git status`, `date`, `tools/usage-report.py` |

Effort: judge high, architect high, rest omit `effort:` (default). Never `max`. (`effort: medium/low` acceptance in Claude Code frontmatter is hypothesis, untested.) **Planner and judge run Sonnet from the start** (2026-12-03 practice run: Opus = 69% of 74.6M tokens; Opus is kept only for the architect at G1). At 70% the architect drops to Sonnet, breakers sequential. Maker never Opus.

## 3. Output formats

- **requirements.md:** one line per `R<n>` or `A<n>`; every A has a default assumption.
- **plan.md:** starts with the **card table** `| Card | On? | Mode (C1) | Reason | Spec line |` (C1 always on, max 4 cards), then the **mapping table** `| R/A | Invariant (I…) or T1 item | Card |` (every R and A has at least one row). Then: decision table `| Id | Label | Question | Option 1 | Option 2 |`, data model with a table **constraint name → error code** (no constraint may surface as a 500), invariants, job list `| Job | R | Tier | Files | Order | File-independent? |`.
  - **Terse, diffs only.** After the first draft, the planner sends only what changed; it never re-emits the whole CONTRACT or plan. Each section stays short.
- **gate-G<n>.md:** `| Id | Decision | Rule applied | Escalate? |`, at most ~150 lines.
- **break-<job>-<n>.md:** per defect: R id, `curl` repro, expected, actual, severity.
- **jobs/<n>.md** (written by the orchestrator): R ids, CONTRACT slice, files allowed, tests that must pass, tier, and **existing tests that may be affected** (found with `grep` on the files the job touches).
- **Replies to the orchestrator:** every subagent replies in **at most 10 lines** (result, pass / fail / skipped counts, path of the detailed file). Longer → the orchestrator sends it back to be rewritten.
- **arch-review-G<n>.md:** per point: ref (A / R / CONTRACT line), problem, evidence (`file:line` or arithmetic), proposed fix, level (blocking / should fix / suggestion). Ends with a "Missed" section. Max 1,200 words.

## 3b. Orchestrator diet (usage is the top risk)

- Per turn: STATUS ≤30 lines + job file ≤80 lines + replies ≤10 lines each. No code/full diffs/full outputs. Allowed machine outputs only: `git status --porcelain`, `git diff --exit-code`, `usage-report.py` one line.
- Pass paths + 5-line handoff; never `cat` large file. Excerpts `file:line` only.
- One turn per job boundary (git+merge+STATUS+push+usage). Scribe async never blocks.
- Reply >10 lines → send back. Prompts logged; scribe audits ≤2 paths per call.
- **Scribe owns all record writes** (STATUS, log, `checks.md` shape, METRICS, TIMELINE, TWIST-LOG, usage-log, `work/INDEX.md`, README Live status). The orchestrator sends one-line facts and commits; it never reads `work/breaks/break-*.md` or `checks.md` in full — verdict line only. (2026-12-03 run: orchestrator = 58.5% of tokens, scribe ran once.)
- **Per-agent soft caps:** maker 600k tokens/job, breaker pair 800k/job — measured per agent type with `usage-report.py --since <job_start>`; tier `ran` only when one job of that type ran in the window, otherwise boundary total ÷ jobs running, tier `hypothesis` (the script cannot attribute parallel jobs) (2026-12-03 run: maker avg 460k). Over cap → split the job or escalate; record the over-cap in `checks.md`.
- Measure: the **scribe** runs `usage-report.py` at every job/gate boundary and appends a token-proxy row to `work/usage-log.md` (tokens since U0 + implied 5h % per the calibration in the file header, `12-ops.md §4`); cache-read delta growth >10% over 3 jobs → split/batch, log CORE GAP (hypothesis, measure run-5).
- Agent prompt = job-file path + named sections + line ranges only, never "read whole core". Scribe checks prompts contain ≤2 paths + no `cat` (hypothesis, checkable in log).

## 4. Parallel makers

- One maker at a time by default.
- At most **2 makers** when the planner marks two jobs as file-independent and the judge approves it at G1.
- Every job runs in its own worktree on its own job branch (`04-job-flow.md §1b`). The second maker of a pair uses its own compose project and `API_PORT=8081` (Q110).
- **The worktree is cut from local `main` HEAD**, never from a pushed commit. After creating it, check `git -C <worktree> log -1` equals `HEAD`; if not, remove it and run the job sequentially.
- Breakers run **sequentially after both makers committed**, each against its own job worktree app, **before** that job merges, so `main` stays green. Merges are sequential: if `main` moved, **merge `main` into the second job branch** (never rebase: rebase needs a force push, which is forbidden), re-run its full maker suite, then re-break the affected area only. A maker that finishes first waits.

## 5. Limits of the "blind judge"

The judge **never sees** `work/reviews/arch-review-G<n>.md`. Flow: the architect advises → the planner revises the plan and writes "accepted / not accepted + reason" **at the end of `arch-review-G<n>.md`, never in the plan** → the judge sees only the revised plan (D2).

The judge does not see the **reasoning column** of the decision table, but it reads the draft CONTRACT, data model and job list, so it still sees part of the planner's thinking. Never call the judge "fully blind".

## 6. Architect and the organizer gate (D1)

- **Why this role exists:** independent review catches reasoning errors the writing AI misses. An architecture error flows into every later job, so a review at G1 pays the most.
- **One pass per gate.** The planner answers every point once; there is no second architect round unless a point is blocking and the planner rejects it.
- **A human answer beats architect advice.** If an architect point clashes with a capacity answer the human already gave, the planner holds the human's choice, writes "not accepted + reason" and flags it to the judge.
- **Organizer gate (one switch for all external AI):** the architect runs **Opus, high effort at G1** by default (`External AI: not allowed`); at G2 (delta only) it runs **Sonnet** via model override. Only if the organizers allow third-party AI (gate D1, decided at `/preflight` 09:30): **Muse** (`muse-spark-1.3`, Meta API) and **Gemini** (`gemini-4-neon`, Google API, second reviewer via `bash tools/gemini-review.sh`, same fixed instruction) both review, each only if its key is present. Both advise only; the judge decides. A later answer changes nothing.
- **Fixed instruction for Muse:** the script always sends `tools/muse-prompt.md` before the files. Text (the generated harness copies it to `tools/muse-prompt.md`):

  ```
  You are an independent architecture reviewer for a backend built in a 9-hour hackathon. You only review; you never approve. Check the attached files for: (1) contradictions between spec, contract, plan, data model and scaffold; (2) numbers without a source or wrong arithmetic; (3) security, concurrency and load risks in the design; (4) status-code order and error shape vs the contract; (5) anything the hidden tests could fail; (6) every DB error code a constraint can raise is mapped (never a 500), CHECK constraints are not stricter than the validator, and non-ASCII / redirect handling cannot crash. For each point give: ref (A/R/contract line), problem, evidence (file:line or arithmetic), proposed fix, level (blocking / should fix / suggestion). End with a "Missed" list of what you could not check. Max 1,200 words. Do not act as an orchestrator or ask for more input.
  ```
  The architect writes everything to its file and replies in at most 10 lines. Missing prompt file → the script exits with an error.
- **SCAFFOLD:** always sent at G1; at G2 only if the twist touches scaffold code (hooks, errors, db).
- **Calling Muse:** `bash tools/muse-review.sh <files>` → `POST https://api.meta.ai/v1/responses`, model `muse-spark-1.3`, key `MUSE_AI_API` from `.env` (loaded in a subshell, never printed). Never a `-contributor` model. Failure (no key, 401, 404, 429 after 2 tries, over 120 s, empty reply) → the architect reviews with the gate's own model (Opus at G1, Sonnet at G2) using the same prompt.
- **Timebox:** 10–15'. Over time → go on to the judge and log it.
- **Parameters:** subagent `effort: high`; Muse API `max_output_tokens` and `reasoning.effort` (Spark 1.3 accepts up to `xhigh`); the script sets both.
