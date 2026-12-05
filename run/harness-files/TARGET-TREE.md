# TARGET-TREE.md — the complete submission repo (single source of truth)

`tools/check-layout.py` reads the fenced `layout` block below. The drawn tree in the debate prompt is a readable summary; this file is the complete list. After the plan is applied, this file lives at `harness-files/TARGET-TREE.md` (shipped, because `generate.py` copies all of `harness-files/`).

Markers, one entry per line:
- `R <path>` — required: must exist and be tracked by git.
- `O <path>` — optional: allowed, may be missing.
- `G <glob>` — required group: at least one tracked file must match.
- `A <glob>` — allowed group: any number of tracked files may match, including none.
- `F <glob>` — forbidden: no tracked file may match (fails the run).
- `ROOT <name>` — the root allow-list: every top-level tracked entry must be named here.
- `C <key> <path>` — conditional, set by a `check-layout.py` flag. Only key: `spec-public` (flag `--spec-public yes|no`, default `yes`; the orchestrator passes the answer recorded at /start). `yes` → like `R`; `no` → like `F` (the file must be untracked; /start already added it to `.gitignore`). Checked from `step8`.

Phases (each phase also checks every entry of the earlier phases):
- `--phase step8`: after docs round 2. Entries with no tag.
- `--phase g3`: the pre-G3 checklist. Adds entries tagged `@g3`.
- `--phase submit`: after G3 SUBMIT, after `make-ending.py` and the chat-log export, before the final push and tag. Adds entries tagged `@submit`.
- In an earlier phase, a later-phase entry counts as allowed (`O`/`A`), never as unexpected (for example `work/raw/**` and `docs/openapi.json` may already exist at `step8`).
- Globs are anchored at the repo root and `**` crosses folders. `F logs/**` never matches `work/logs/x` (no right-anchored matching such as `PurePosixPath.match`); `--selftest` covers this case.
- Early stop (03-lifecycle.md early-stop rule): the phases not reached are recorded as NOT RUN; `check-layout.py --phase step8` still runs at cleanup, and its result is a `checks.md` row.

```layout
# ---------- root allow-list ----------
ROOT README.md
ROOT CLAUDE.md
ROOT harness.html
ROOT beginning.html
ROOT ending.html
ROOT BUILD-REPORT.md
ROOT MANIFEST.sha256
ROOT .gitignore
ROOT .dockerignore
ROOT .env.example
ROOT Dockerfile
ROOT docker-compose.yml
ROOT package.json
ROOT package-lock.json
ROOT tsconfig.json
ROOT vitest.config.ts
ROOT LICENSE
ROOT api
ROOT tests
ROOT .claude
ROOT harness-files
ROOT breaker-tests
ROOT docs
ROOT work
ROOT tools
ROOT chat-logs
ROOT reports

# ---------- reports (D-30: user-ordered handover folder — allowed, never required) ----------
A reports/**

# ---------- root files ----------
R README.md
R CLAUDE.md
R harness.html
R beginning.html
R ending.html @submit
R BUILD-REPORT.md
R MANIFEST.sha256
R .gitignore
R .dockerignore
R .env.example
R Dockerfile
R docker-compose.yml
R package.json
R package-lock.json
R tsconfig.json
O vitest.config.ts
R LICENSE

# ---------- app (written on the day; job-1 scaffold maker, then job makers) ----------
G api/src/**/*.ts
A api/src/**
A api/migrations/*.sql
G tests/**/*.test.ts
A tests/**

# ---------- .claude (generated) ----------
R .claude/settings.json
R .claude/agents/architect.md
R .claude/agents/doc-reviewer.md
R .claude/agents/judge.md
R .claude/agents/maker.md
R .claude/agents/planner.md
R .claude/agents/reader.md
R .claude/agents/scribe.md
R .claude/agents/security-breaker.md
R .claude/agents/test-breaker.md
R .claude/agents/twist-handler.md
R .claude/commands/flow-status.md
R .claude/commands/preflight.md
R .claude/commands/resume-flow.md
R .claude/commands/speedup.md
R .claude/commands/start.md
R .claude/commands/stop-to-submit.md
R .claude/commands/twist.md
R .claude/hooks/compact-handoff.py
R .claude/hooks/guard-breaker-tests.py
R .claude/hooks/selftest.sh
R .claude/skills/flow/SKILL.md
R .claude/skills/flow/SCAFFOLD.md
R .claude/skills/flow/DISPLAY.md
R .claude/skills/flow/JUDGE-RULES.md
R .claude/skills/flow/LOAD.md
R .claude/skills/flow/SECURITY.md
R .claude/skills/flow/TWIST.md
R .claude/skills/flow/VERIFY.md
R .claude/skills/flow/cards/INDEX.md
R .claude/skills/flow/cards/C1-identity.md
R .claude/skills/flow/cards/C2-contention.md
R .claude/skills/flow/cards/C3-state-time.md
R .claude/skills/flow/cards/C4-collections.md

# ---------- harness-files (copied whole by generate.py; flat + cards/) ----------
G harness-files/[01][0-9]-*.md
R harness-files/QUESTIONS.md
R harness-files/RUNBOOK.md
R harness-files/BUILD-HARNESS.md
R harness-files/INDEX.md
R harness-files/VERSION
R harness-files/generate.py
R harness-files/generated-templates.md
R harness-files/generated-code.md
R harness-files/SHA256SUMS
R harness-files/TARGET-TREE.md
G harness-files/cards/*.md
F harness-files/harness/**
F harness-files/kit/**

# ---------- breaker-tests (generated kit + breakers' tests) ----------
R breaker-tests/routes.ts
R breaker-tests/helpers.ts
R breaker-tests/framework.test.ts
R breaker-tests/helpers.selftest.ts
R breaker-tests/manual/db-stop.test.ts
R breaker-tests/package.json
R breaker-tests/package-lock.json
R breaker-tests/vitest.config.ts
A breaker-tests/**/*.test.ts

# ---------- docs (judge-facing) ----------
R docs/CONTRACT.md
R docs/DECISIONS.md
R docs/BEYOND-SPEC.md
R docs/CAPACITY.md
R docs/TRACEABILITY.md
R docs/HARNESS.md
R docs/METRICS.md
R docs/TIMELINE.md
R docs/TWIST-LOG.md
R docs/HARNESS-OVERVIEW.md
R docs/agents.html
R docs/flow.html
R docs/FINAL-REPORT.md @g3
R docs/openapi.json @g3
R docs/adr/0000-template.md
A docs/adr/[0-9][0-9][0-9][0-9]-*.md
G docs/adr/[0-9][0-9][0-9][0-9]-*.md @g3   # at least one ADR besides 0000-template.md
O docs/landing.html

# ---------- work (flow records; internal, committed as evidence) ----------
R work/README.md
R work/INDEX.md
R work/STATUS.md
C spec-public work/spec.md
R work/requirements.md
R work/plan.md
R work/checks.md
R work/usage-log.md
G work/domain/*.md
G work/jobs/*.md
A work/jobs/.gitkeep
R work/gates/gate-G1.md
O work/gates/gate-G2.md
R work/gates/gate-G3.md @submit
R work/reviews/arch-review-G1.md
A work/reviews/arch-review-G*.md
G work/reviews/doc-review-*.md
A work/breaks/break-*.md
A work/twist-*.md
A work/twist-delta-*.md
G work/raw/** @g3
A work/logs/.gitkeep
G work/logs/*_preflight.md
G work/logs/*_s[0-9]*.md
R work/templates/STATUS.md
R work/templates/job.md
R work/templates/checks.md
R work/templates/break.md
R work/templates/decision-card.md
R work/templates/INDEX.md
R work/templates/LICENSE

# ---------- tools (generated) ----------
R tools/muse-review.sh
R tools/gemini-review.sh
R tools/muse-prompt.md
R tools/usage-report.py
R tools/make-beginning.py
R tools/make-ending.py
R tools/make-harness-page.py
R tools/check-layout.py
R tools/export-chat-logs.py
R tools/gen-openapi.ts

# ---------- chat-logs (export-chat-logs.py at cleanup step 0 and before the final push) ----------
A chat-logs/.gitkeep
G chat-logs/**/*.jsonl @submit
G chat-logs/*.md @submit
R chat-logs/all-dialogue.md @submit
R chat-logs/session-index.md @submit

# ---------- forbidden anywhere ----------
F .env
F **/.env
F **/node_modules/**
F **/dist/**
F **/*.key
F .claude/worktrees/**
F logs/**
F run*/**
F brain/**
F kit/**
F core-final/**
F .claude/settings.local.json
F api/Dockerfile
F api/docker-compose.yml
F work/gate-*.md
F work/break-*.md
F work/arch-review-*.md
F work/doc-review-*.md
```

Notes
- `breaker-tests/package-lock.json` and generated files must also match `MANIFEST.sha256` (BUILD-REPORT check), and `check-layout.py` does not re-hash them.
- Clean-clone check: `git clone <repo> "$TMPDIR/cc" && git -C "$TMPDIR/cc" ls-files` is compared with this block, and so is `git ls-files` in the working repo. Any difference between the two lists (untracked or ignored files the judge won't get) fails.
