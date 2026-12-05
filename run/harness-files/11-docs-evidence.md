# 11 — Documentation and evidence

**In short:** the judges score documentation. Every file the judges read is in the repo and in English. Every number in the docs must point to its source. The doc-reviewer checks this.

## 1. Documents in the submitted repo (English, Q20)

| File | Content | Written when |
|---|---|---|
| `README.md` | First 5 lines: what the app is, how to run it, how to test it, how it was built, links. Then: **"Try it in 2 minutes"** (5–7 copy-paste `curl` calls with expected status/body: health → register → login → one authenticated create → one list/get → one error case; credential header per C1 mode from CONTRACT — none/token/header/roles, roles adds one 403 call; filled from CONTRACT by the step-8 docs maker), architecture + Mermaid diagram, API, R → test table, "with more time" (Q51, Q53, Q138). **"How this was built"** section with the Mermaid process diagram and **real numbers of this run** (see below) | Step 8 |
| `docs/CONTRACT.md` | The approved contract | G1, G2 |
| `docs/DECISIONS.md` | Decisions, what we did not do and why (Q136); accepted risks | G1, updated continuously |
| `docs/BEYOND-SPEC.md` | Risk → decision → code → test | After each T1 job |
| `docs/TWIST-LOG.md` | When the twist came, what changed, what it broke | G2 |
| `docs/TRACEABILITY.md` | R → code file → test, with tiers | After each job (Q133) |
| `docs/HARNESS.md` | Why makers and breakers are separated; flow diagram with **real numbers** (jobs, breaker defects found, gates passed); hooks; **honest limits**; the **"defect found → fixed"** table (defect, who found it, fix job, proving test) | Step 8 (Q132) |
| `docs/CAPACITY.md` | Load assumptions → arithmetic → config → measured numbers. Shows system-design thinking | §1–3 at step 1b, §4 at G3 |
| `docs/METRICS.md` | Time per step, breaker rounds, defects found, **cost of the run** (tokens by agent, 5-hour and weekly usage at start and end, minutes) | **A scoped docs job in step 8** (maker writes, doc-reviewer checks), not left to G3 |
| `docs/TIMELINE.md` | Timeline for judges: time · step · result (DONE / FAIL) · evidence link (gate, job, break). Built from the log and `git log` | Step 8, same docs job (maker writes, doc-reviewer checks against the log) |
| `docs/adr/` | 3–5 ADRs for real decisions (Q52) | Step 8 |
| OpenAPI | Generated from the Fastify schemas (Q54). **The number of operations (path + method) must equal the number of endpoints in the CONTRACT**; the doc-reviewer counts operations, not paths. Swagger is registered **before every route**, including `/health`. `docs/openapi.json` is generated only by `tools/gen-openapi.ts` (J7, then re-run at step 8 after any CONTRACT change). Never hand-edit `openapi.json`; a hand edit is overwritten without warning and the diff is a docs defect | Step 8 |

**Showing judges the process** (Felix, 02/12): the judges grade the repo, not the terminal, so the process must be readable in two minutes.

- **What is submitted:** a public GitHub repo. A judge runs `git clone` → `docker compose up` → hidden tests on port 8080. The judge **reads** the README, `docs/`, the harness and the chat logs on GitHub, with no Docker needed.
- **The process diagram is Mermaid, inside `README.md`**, in the "How this was built" section. Not an HTML file as the main version: GitHub does not run HTML but does render Mermaid.
- **English**, as a flow from spec to submission (simplified from the run's `beginning.html` / `ending.html` (see 12-ops.md §2)).
- **Real numbers of this run**, not a generic picture: real gate times, job count, defects found and fixed, tests pass / fail / skipped, and the cost of the run. Example cell: `G1 · 10:32 · 21 review points, 2 escalations`.
- **Who writes it:** the maker of the step-8 docs job builds the diagram from the log, `git log` and `work/checks.md`, plus `docs/TIMELINE.md`. The **doc-reviewer** checks every number against its source; a number without a source is rejected.

**Cost of the run** (Felix, 02/12): the README and METRICS show what the run cost: total tokens and the share per agent, the 5-hour and weekly usage percentages at the start and at the end, and the minutes worked. Judges value a harness that is transparent about its cost. On the day, only two usage readings are needed (start and end), so this adds no extra interruptions.

The doc-reviewer runs at most **2 rounds per run** (not per step-8 invocation). Step 8 = skeleton once + final once (`03-lifecycle.md` Round 1/Round 2). Twist docs are a delta-only job (README twist section + TRACEABILITY rows + TWIST-LOG); no new doc-review round unless the CONTRACT changed shape (`15-twist-plan.md` §9). Each round uses a new maker to fix problems (Q139). (2026-12-03 run: 6 docs jobs + 5 review rounds under a per-invocation cap.)

## 2. Doc-reviewer checklist (Q140)

- [ ] A stranger can run the app after 5 minutes of reading
- [ ] A stranger can **use** the API from the README alone: the doc-reviewer **runs** every "Try it in 2 minutes" `curl` example (tier `ran`) against the app the orchestrator started on 8080 and pastes the real outputs; app not up → NOT RUN with the reason, never passed
- [ ] No stale state: no "pending" for a passed gate, job counts match `git log`, the METRICS top table is filled (or its empty rows deleted)
- [ ] The architecture is clear in 2 minutes
- [ ] Every BEYOND-SPEC row points to a passing test
- [ ] No broken links
- [ ] Results are always written to `work/reviews/doc-review-<n>.md` (02-agents.md §1)
- [ ] TIMELINE and the "defect found → fixed" table match the log and `work/breaks/break-*.md`
- [ ] The cost figures in README and METRICS match `tools/usage-report.py` output
- [ ] README commands work, including `npm --prefix breaker-tests ci` before the breaker tests. The maker test command has `--build`: `docker compose run --build --rm test` (05-verify.md §6)
- [ ] OpenAPI operation count equals the CONTRACT's
- [ ] **How to check:** every number in the docs is checked against its source file, with `file:line`; the file has a "Missed" section

## 3. Evidence of the process (committed to the repo, Q19, Q134)

- `work/`: STATUS, requirements, plan, gate, jobs, break, checks, raw. Nothing deleted. `work/README.md` explains each file type. At step 8 the **scribe** writes `work/INDEX.md`: one line per file group (`work/gates/` gate files, `work/reviews/` arch-review and doc-review files, `work/breaks/` break files, `raw/`, jobs) with its count and a link, so a judge never browses 50+ flat files.
- `breaker-tests/`: committed to the repo (Q58).

## 4. Log

- **File:** `work/logs/YYYYMMDD-HHMM_<harness-version>_s<n>.md`. Times in Toronto time. `s<n>` is the orchestrator session number.
- **Content:** one line per step with time, progress line, result and a link to the evidence. Gates and escalations are highlighted.
- **Append only**; old lines are never edited.
- **Times come from `date '+%H:%M'`**, never typed by hand. The elapsed-time clock (`****h:mm****`) is computed from `run_start` in STATUS, not counted by hand.
- `work/STATUS.md` has **no step-log table** (it duplicates the log). `docs/METRICS.md` takes its times from `git log` and the log.
- **Raw chat logs** (export) go in `chat-logs/` with the same file names (Q57).
- Subagent chat logs are stored separately if the export allows it (Q135). **Luma requires chat logs.**
- **Export method:** run `python3 tools/export-chat-logs.py` (scribe, at cleanup step 0 and before the final push). It copies the session files Claude Code stores at `~/.claude/projects/<project folder>` (main session `<session>.jsonl`; subagents in `<session>/subagents/*.jsonl`) since `run_start` into `chat-logs/` (mirrored), writes one `.md` per session, and redacts keys, every `.env` value, emails and the home path; it fails with file:line on any leftover secret. Rehearsal in 14-preflight-checks.md §K5 tests this (`--selftest`).

## 5. Harness version (Q164)

Version chain: harness-files → verN. The generated harness is built from harness-files only per BUILD-HARNESS.md. Flow is one-way: core → generate version → run → update core.

## 6. Run reports

**`ending.html` (before the report):** after ALL DONE, Claude generates `ending.html` from the run's own files only (logs, `work/`, METRICS, TWIST-LOG, usage-log, `git log`). **First block is the completion banner:** `ALL DONE — G3 <verdict> · <HH:MM ET> · tag <tag> · <n> jobs · tests <p>/<f>/<s>` (each value from its source file; the verdict only from the single `Verdict:` line of `work/gates/gate-G3.md` — none → "G3 verdict line missing", several → "G3 verdict ambiguous"; red border unless SUBMIT; missing source → say so, never invent). Then: planned vs real time per step, gate results, each agent's real work (jobs, defects, fix jobs, tokens, minutes), twist and G2 result, cost of the run, CORE GAP lines, hypotheses answered. Every number links to its source file; nothing is typed by hand. It is never made by the orchestrator during the run. `beginning.html` is its before-the-run mirror (12-ops.md §2).

After each run, write a report at the root of the harness repo. Use only measured figures:

- Real time of each step and each job (by tier T1 / T2 / T3), against the timebox.
- Number of breaker rounds, defects found, guard proofs.
- Number of escalations, and how often the judge chose differently from the human.
- Tokens: total, and the average per new maker. Escalation thresholds are set after the first numbers.
- Claude usage: number of main sessions, subagent runs, tokens per role, from `tools/usage-report.py`. Usage percentages are reported at start and end only (Q6).
- Time spent on the twist.
- The three biggest lessons and three things fixed.

## 7. Known documentation gaps

- The Mermaid diagram in the README template has three blocks (client → api → db). On the day, draw the real layers (route → service → repository → db).
- OpenAPI (Q54): `@fastify/swagger`, written to `docs/openapi.json` (see 08-stack-scaffold.md §1).
- Check the Q140 checklist with a real person: ask someone who has not read the repo to follow the README in a trial, and record where they get stuck.
