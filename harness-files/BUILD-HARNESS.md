# BUILD-HARNESS — generate the runnable harness from harness-files md only

**Rule:** a folder holding only `harness-files/` must produce a working harness. The md files are authoritative; one stdlib parser, `generate.py`, extracts them byte-exact (no LLM retyping, no copy from a prior harness). No history is shipped.

**Command:** in a git checkout of this repo: `python3 harness-files/generate.py --out run` → 77 files + `MANIFEST.sha256` + `BUILD-REPORT.md` + `harness.html` + `docs/HARNESS-OVERVIEW.md`, with `harness-files/` copied into `run/`. Never generate into the repo root (the generator refuses). Run it in prep, not on the run day: the folder holds everything from the start. Dry-run: `--out run-dry`. Backup: `run-<version>.tgz` in the repo root; the version lives in `harness-files/VERSION` and in `BUILD-REPORT.md`, never in a folder name.

## 0. Inputs

`00-event.md` through `16-progress-display.md`, `cards/INDEX.md`, `cards/C1-identity.md`, `cards/C2-contention.md`, `cards/C3-state-time.md`, `cards/C4-collections.md`, this file, `generated-code.md`, `generated-templates.md`. Code blocks in `08-stack-scaffold.md §4b`, `05-verify.md §5b`, `13-enforcement.md §3` and `tools/` below are normative.

Build order: `generate.py` writes every file in §1 from `generated-code.md` (non-md bytes) and `generated-templates.md` (md verbatim), writes the two empty `.gitkeep` files, substitutes `<harness-version>` (§4), checks the set equals §1 and the SHA list; then run §3. `00-event.md` through `16-progress-display.md` win over templates on any conflict: fix the template in `generated-*.md`, never the generated copy.

`generated-code.md`: one fenced block per non-md generated file, exact bytes, path as heading. Includes `breaker-tests/package-lock.json`, `.claude/settings.json`, `.claude/hooks/*`, `tools/*.py`, `tools/*.sh`, `.gitignore`. `generated-templates.md`: one fenced block per md generated file, verbatim, path as heading. Check: SHA-256 of each generated file equals `SHA256SUMS` (hashes of the 77 §1 files for the current `VERSION`). After a template edit or a `VERSION` change: generate, pass §3 checks 1/3/8, then `generate.py --out <tmp> --freeze`, then re-generate in a clean folder and confirm `SHA check: PASS`.

## 1. Files to generate

```
CLAUDE.md
README.md
.gitignore
.dockerignore
.env.example
.claude/agents/architect.md
.claude/agents/doc-reviewer.md
.claude/agents/judge.md
.claude/agents/maker.md
.claude/agents/planner.md
.claude/agents/reader.md
.claude/agents/scribe.md
.claude/agents/security-breaker.md
.claude/agents/test-breaker.md
.claude/agents/twist-handler.md
.claude/commands/flow-status.md
.claude/commands/preflight.md
.claude/commands/resume-flow.md
.claude/commands/speedup.md
.claude/commands/start.md
.claude/commands/stop-to-submit.md
.claude/commands/twist.md
.claude/hooks/compact-handoff.py
.claude/hooks/guard-breaker-tests.py
.claude/hooks/selftest.sh
.claude/settings.json
.claude/skills/flow/SKILL.md
.claude/skills/flow/SCAFFOLD.md
.claude/skills/flow/DISPLAY.md
.claude/skills/flow/JUDGE-RULES.md
.claude/skills/flow/LOAD.md
.claude/skills/flow/SECURITY.md
.claude/skills/flow/TWIST.md
.claude/skills/flow/VERIFY.md
.claude/skills/flow/cards/INDEX.md
.claude/skills/flow/cards/C1-identity.md
.claude/skills/flow/cards/C2-contention.md
.claude/skills/flow/cards/C3-state-time.md
.claude/skills/flow/cards/C4-collections.md
breaker-tests/routes.ts
breaker-tests/helpers.ts
breaker-tests/framework.test.ts
breaker-tests/helpers.selftest.ts
breaker-tests/manual/db-stop.test.ts
breaker-tests/package.json
breaker-tests/package-lock.json
breaker-tests/vitest.config.ts
tools/muse-review.sh
tools/gemini-review.sh
tools/muse-prompt.md
tools/usage-report.py
tools/make-beginning.py
tools/make-ending.py
tools/make-harness-page.py
tools/export-chat-logs.py
tools/check-layout.py
tools/gen-openapi.ts
docs/CONTRACT.md
docs/DECISIONS.md
docs/BEYOND-SPEC.md
docs/CAPACITY.md
docs/TRACEABILITY.md
docs/HARNESS.md
docs/METRICS.md
docs/TIMELINE.md
docs/TWIST-LOG.md
docs/adr/0000-template.md
work/README.md
work/templates/STATUS.md
work/templates/job.md
work/templates/checks.md
work/templates/break.md
work/templates/decision-card.md
work/templates/INDEX.md
work/templates/LICENSE
chat-logs/.gitkeep
work/logs/.gitkeep
```

Exclude spec-specific overlays such as `wallet/*`. Keep `chat-logs/.gitkeep` and `work/logs/.gitkeep`; no transcript or log content is generated. `package-lock.json` is kept verbatim inside `generated-code.md`; the generated harness stays md-sourced but byte-exact. The Dockerfile and compose recipes live in `.claude/skills/flow/SCAFFOLD.md §2–§3` (and `08-stack-scaffold.md §2`), not as separate files, until job 1 builds them.

## 2. Content rules

- `CLAUDE.md`: orchestrator only coordinates, never edits app code; branch per job; STATUS at every job/gate boundary; three blocks only (`*** DONE`, `>>> NEED YOU`, `>>> TWIST RECEIVED`); English everywhere.
- `README.md`: app name on line 1, What/Run/Test, then the **Live status** block — updated in real time at every job/gate boundary (scribe rhythm, same as STATUS; final line at ALL DONE per `12-ops.md §6` step 0) — then a **"Try it in 2 minutes"** curl walkthrough (health → register → login → create → list/get → error case, expected status/body; credential header per C1 mode from CONTRACT; doc-reviewer runs every example against the app the orchestrator started). `beginning.html` / `ending.html` / `harness.html` use the dark card theme (bg `#0b0f14`, cards, no wide tables); Markdown follows the reader's GitHub theme.
- Agents: frontmatter `name, model, effort, tools` per table below; body = Job + Sees (paths only) + Writes + Steps + Reply cap. No `read whole core`.
- Commands: `preflight` read-only plus READY/FAIL plus optional `beginning.html` line; `start` intake per `12-ops.md §2` (spec text or path to `work/spec.md` verbatim); `twist` text-or-path Part-2-only per `15-twist-plan.md §2`; `resume-flow` STATUS plus git status then continue; `flow-status` read-only.
- `settings.json`: deny `Read(**/.env)`, `Edit(**/.env)`, `push --force`; allow `docker,npm,git,gh,node,python,bash tools/muse-review.sh:*`; PreToolUse matcher `Write|Edit|MultiEdit` to hook; SessionStart matcher `compact` to 5-line handoff.
- Hooks: block writes to `*/breaker-tests/*` when `agent_type` is not `test-breaker` or `security-breaker`; block writes to `.claude/settings.json` and `.claude/hooks/*` by anyone; exit 2 on block; handle Edit `file_path` and MultiEdit. `compact-handoff.py` injects a 5-line handoff on compaction.
- Kit: no spec routes hard-coded; every case in `05-verify.md §5b` reads `breaker-tests/routes.ts`; missing profile field fails job 1 loudly, never guesses.

### 2.1 Models — per `02-agents.md §2`

| Agents | Model | Tools |
|---|---|---|
| architect at G1 only | Opus, high | Read/Glob/Grep, Write `work/` only; architect Bash only `tools/muse-review.sh:*` |
| reader, planner (all steps), judge (all gates), architect at G2 (Sonnet override), maker, test-breaker, security-breaker, twist-handler, doc-reviewer | Sonnet | maker all tools; breakers Read/Write/Bash; twist-handler no Bash, one file; doc-reviewer Read/Glob/Grep plus Write `work/reviews/doc-review-*.md` plus `Bash(curl:*)`, `Bash(docker compose ps:*)` |
| scribe | Haiku | Read/Glob/Grep/Write/Edit (owned record files only) + Bash `git log`, `git status`, `date`, `tools/usage-report.py`, `tools/export-chat-logs.py`, `tools/check-layout.py` |

Effort: judge high, architect high, rest omit `effort:` (default; `effort: medium/low` acceptance is hypothesis, untested — see RUNBOOK risks). Planner and judge run Sonnet from the start (2026-12-03 practice run: Opus = 69% of tokens). At 70% architect drops to Sonnet, breakers sequential. Maker never Opus.

### 2.2 Diet, batching, caps — per `02-agents.md §3b`, `04-job-flow.md §2-§3`, `05-verify.md §6`

- Per turn: STATUS 30 lines max plus job file 80 lines max plus replies 10 lines max each. No code, full diffs, or full outputs. Allowed machine outputs only: `git status --porcelain`, `git diff --exit-code`, `usage-report.py` one line.
- Pass paths plus 5-line handoff; never `cat` a large file. Excerpts as `file:line` ranges only.
- One turn per job boundary (git plus merge plus STATUS plus push plus usage). Scribe async, never blocks.
- Reply over 10 lines is sent back. Agent prompt equals job-file path plus named sections plus line ranges, never whole core. Scribe audits prompts for 2 paths max and no `cat`.
- Breaker caps: T1 max 3 rounds then decision card per `07-stop-rules.md §8`; T2 max 2; T3 zero new. Combined T2 still writes `break-<job>-test.md` plus `break-<job>-security.md`.
- Measure: the **scribe** runs `usage-report.py` at every job/gate boundary and appends a token-proxy row to `work/usage-log.md` (tokens since U0 + implied 5h % per the calibration in the file header, `12-ops.md §4`); cache-read delta growth over 10% across 3 jobs means split or batch and log a core gap (hypothesis). Per-agent soft caps: maker 600k tokens/job, breaker pair 800k/job (per agent type `--since <job_start>`; parallel jobs → total ÷ jobs, `hypothesis`); over cap → split or escalate, recorded in `checks.md`.

### 2.3 Generators `tools/make-beginning.py`, `tools/make-ending.py`, `tools/make-harness-page.py`

- `make-harness-page.py` → `harness.html` (open offline) + `docs/HARNESS-OVERVIEW.md` (same content for GitHub, Mermaid flow; the generated README links it) + `docs/agents.html` + `docs/flow.html` (team and flow pages, prep-repo look, embedded in the generator). **Static**, written once by `generate.py`: what the harness is, the flow of the day (steps, gates G1/G2/G3, twist branch), the work sheet (what one job goes through: job file, tier table, rhythm), every agent with model, effort, tools and job, commands, blocked actions and hooks, cards, the external-AI rule (never a key). No reload, no run state (live progress = `/flow-status`). Inputs: `.claude/agents/*`, `.claude/commands/*`, `.claude/settings.json`, `SKILL.md` §1 + §3, cards. `--check` passes: zero network imports, no refresh tag, G1–G3 in the flow, Mermaid present.
- `beginning.html` is written by `/preflight` (READY) for this run: stop point + steps; the team links to `harness.html` instead of repeating it.

- `make-beginning.py` inputs: agent frontmatter models, `SKILL.md` steps. `make-ending.py` inputs: `work/logs/*`, `work/STATUS.md`, `work/usage-log.md`, `docs/METRICS.md`, `docs/TWIST-LOG.md`, `docs/TIMELINE.md`, git log.
- Output: one static HTML file each, no network. Every number links to its source file and line. Beginning shows planned agents, steps, and stop point. Ending shows points, token usage, job table, twist log, and evidence links.
- Check: `python3 tools/make-beginning.py --check` and `python3 tools/make-ending.py --check` pass; neither imports sockets nor fetches remote URLs.
- `tools/gen-openapi.ts` → `docs/openapi.json` (J7, re-run at step 8 after any CONTRACT change): regenerates the OpenAPI spec from the running app's swagger plugin plus a deterministic CONTRACT overlay (Bearer auth, flat error shape, per-endpoint error codes from CONTRACT §5). The `ERRORS` table is filled by J7 from CONTRACT — never hand-edit `docs/openapi.json`.

## 3. Checks

All must PASS and be logged. **Gate before the prep repo was cleaned (2026-12-03): 1, 3, 8 + generator checks ran and passed.** 2, 4, 5, 6, 7 need a live Claude session or Docker: run them in the next practice dry-run (RUNBOOK prep step 6).

1. `bash .claude/hooks/selftest.sh` gives 11/11 PASS.
2. Real MultiEdit block in the generated session: main agent write to `breaker-tests/` is blocked.
3. `node breaker-tests/helpers.selftest.ts` gives 13/13 PASS.
4. Compose recipe plus minimal `/health` app: containers up, `/health` 200, database port closed.
5. `/preflight` writes `work/logs/*_preflight.md` with PASS/FAIL per check plus reviewer API ON/OFF; READY prints the optional `beginning.html` line only. Checks 1a/1b included: the log has a PASS row for the real container start (1b); a 1b FAIL makes the run NOT READY.
6. `/start` in Felix's prepared repo (repo + init commit made by him beforehand): login active, repo + init commit verified, `.env` gate, harness commit on top of the init commit, status plus expected twist time.
7. `/twist` dry with text and with path: both save Part 2 only; Part 3 never lands in `work/`.
8. `make-beginning.py`, `make-ending.py` and `make-harness-page.py` `--check` pass: static HTML, zero network, numbers linked to sources; `make-harness-page.py` also writes `docs/agents.html` and `docs/flow.html`.
9. `python3 tools/export-chat-logs.py --selftest` passes (incl. the dialogue selftest: multi-session, session switch, redact, Claude one-line summary) and the export writes `chat-logs/all-dialogue.md` + `chat-logs/session-index.md`. The dialogue files are written at runtime by `tools/export-chat-logs.py`, not by `generate.py`.
10. `python3 tools/check-layout.py --selftest` passes.
11. Dark theme present: `beginning.html` / `ending.html` written by the generators contain `#0b0f14`, and the generated `harness.html` uses its dark palette (grep `background:#1d2433`). BUILD-REPORT records a real source commit (never "unknown"; `generate.py` fails otherwise).
12. BUILD-REPORT honesty — after any copy of generated files to their destination (repo root, app repo, `run/`), run `sha256sum -c MANIFEST.sha256` **in the destination directory** and record the result (PASS + date + path, or FAIL + the differing files) in the destination's BUILD-REPORT.md. A BUILD-REPORT that has never been re-verified in place must say so; never trust the report for any directory other than the one it was generated into (it carries a `Generated into:` line).
13. Kit collection smoke — in the generated folder, `npx --prefix breaker-tests vitest list` (Vitest 3.2.7 — that version has a `list` subcommand and no `--collect` or `--list` flag; if the version changes, re-verify the command first) exits 0 and lists the framework tests. Run at generation time (with PROFILE still null — collection must succeed even though the tests fail loudly on the missing profile) and again at J1 after PROFILE is filled.
14. Exact vitest commands — `work/templates/job.md` contains the mandatory `Test command (exact):` line; the dry-run proves by `vitest list` that the documented maker command collects nothing under `breaker-tests/` and the kit command collects nothing under `tests/`.

## 4. Changes vs templates

All deltas below are **already folded into** `generated-code.md` and `generated-templates.md` (2026-12-03); `generate.py` applies no edits except `<harness-version>` → the text of `VERSION` (labels: log file names, commit message, titles). Paths to the generated folder are written literally as `harness/` (`~/hackathon/harness`). The generated folder contains no angle-bracket version placeholder.

a) Models per §2.1 plus 70% switch per `02-agents.md §2` and `07-stop-rules.md §2`.
b) Diet 10-line cap, batching, usage proxy per §2.2.
c) `/start` intake text-or-path to `work/spec.md` plus brief confirm per `12-ops.md §2`.
d) Breaker caps T1 3, T2 2, T3 0 new per `04-job-flow.md §2` (SKILL.md stop-rule row).
e) Excerpts 2 paths max, no whole-core reads per `05-verify.md §6` (SKILL.md §3b).
f) Beginning and ending generators per §2.3 and `11-docs-evidence.md §6`, `12-ops.md §2`; allowed in `settings.json`.
g) Header-carried credential as C1 plus kit header mode (`auth: "header"` + `headerName` in `routes.ts`) per `08-stack-scaffold.md §3`, `05-verify.md §5b`, `cards/C1-identity.md §2`.
h) Compaction handoff plus MultiEdit guard per `13-enforcement.md §3`.
i) One external-AI switch (organizer gate D1, default not allowed): Muse + Gemini reviewers (`tools/gemini-review.sh`) per `02-agents.md`; `harness.html` overview per §2.3.
j) Practice-run upgrades 2026-12-03 (`improvement-next.md` at repo root): planner+judge Sonnet from the start (Opus architect G1 only); mandatory scribe token proxy + per-agent caps; full-suite budget (max 2/step 7, G3 reuse, flake rule); doc-review max 2 rounds per run + twist delta-only docs; UX entry first at resume; README "Try it in 2 minutes" curl walkthrough; ALL DONE in README Live status + ending.html banner; checks.md column-order validation; BUILD-REPORT source-commit fail-fast.

## 5. Optional kit (prep only)

`kit/debate.md` → `python3 harness-files/generate.py --kit debate --out run-debate` writes the Claude ⇄ Muse debate with a Gemini judge (`brain/`, `.claude/commands/brain-combat.md`, `.env.example` with `MUSE_AI_API=` and `GEMINI_AI_API=`). Never part of the app harness, never generated on the run day.
