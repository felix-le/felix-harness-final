# 13 — Enforcing rules with machines

**In short:** a rule that matters is enforced by a setting or a hook, not only by words. What is still only words is stated openly in `docs/HARNESS.md`.

## 1. Experiment results

| Blocking method | Main session | Breaker subagent | Maker subagent |
|---|---|---|---|
| `deny` in settings | blocked | **blocked too** | — |
| PreToolUse hook reading `agent_type` | blocked | can write | blocked |

- `deny` applies to subagents too, and runs **before** the hook.
- The rule `Write(path)` has no effect. Use `Edit(path)`.
- The hook input has an `agent_type` field when a subagent is the writer.

## 2. Rules in force

| Rule | How it is enforced |
|---|---|
| Only breakers write `breaker-tests/` | Hook (§3) |
| Never read `.env`, never `git push --force` | `deny` in settings |
| The main session never edits code | Words only (CLAUDE.md) |
| Breakers do not read the design reasoning | Tool limits in the agent file; the rest is words |
| Breakers never edit real code | Mandatory git scope check after every breaker (04-job-flow.md §4): `git diff --exit-code api/` + `git status --porcelain` + `git diff --name-only <maker-commit-sha>` vs breaker allowlist (`breaker-tests/`, `work/breaks/break-*.md`, `docs/CAPACITY.md`); any file outside → restore, `checks.md` row, re-run breaker, no merge |
| The CONTRACT changes only at G1 and G2 | Words, plus each change has a line in DECISIONS or TWIST-LOG |
| Nobody edits `.claude/settings.json` or `.claude/hooks/` | `deny Edit(...)` + hook blocking Write / Edit / MultiEdit to these paths (§3). Never `deny Write(...)`: it has no effect (§1) |
| A maker edits only the "Files allowed" | Mandatory git scope check before every maker commit (04-job-flow.md §3): `git status --porcelain` + `git diff --name-only <main-HEAD-sha>` vs Files allowed + whitelist; a file outside → no commit, `checks.md` row, new fix job |
| Guard proofs are not blocked by permissions | Allow exactly the commands needed: `git worktree`, `docker compose -p proof` |
| `.env` never enters a commit | `.gitignore` ships in the harness; `/start` refuses the harness commit if `git check-ignore -q .env` fails or `.env` is staged (12-ops.md §2) |
| The Muse / Gemini keys never leak | Only `tools/muse-review.sh` and `tools/gemini-review.sh` read `.env`, each in a subshell; allow exactly `bash tools/muse-review.sh:*` and `bash tools/gemini-review.sh:*`; keep `deny Read(**/.env)` (12-ops.md) |
| Muse always gets the review instruction | `tools/muse-review.sh` prepends `tools/muse-prompt.md` and exits with an error if the file is missing |
| Breakers' maker-gate and two-file outputs | The orchestrator checks the two files exist and the RED record is in `checks.md` before a job moves on (04-job-flow.md §3) |
| Automatic compaction state | A `SessionStart` hook with matcher `compact` injects the 5-line handoff from STATUS (§4) |
| Sealed twist hints never reach agents | Words + the `/twist` step-1 rule: Part 3 is never saved to `work/twist-<n>.md` (15-twist-plan.md §3) |
| Usage proxy between readings | Words + the job-boundary `tools/usage-report.py` row in `checks.md` (12-ops.md §4) |

**Known limit:** the hook blocks only Write, Edit and MultiEdit. Bash can still slip past, e.g. `echo > breaker-tests/x`. This limit is stated in `docs/HARNESS.md`. Mitigations: the safe guard-proof pattern (05-verify.md §4) and the mandatory git scope checks in 04-job-flow.md §3–§4 (Fix A, md-only). Fix A is detection, not prevention: it catches a Bash write by git after the run and before any merge/commit, so a Bash bypass cannot reach `main` silently — provided the orchestrator runs the check and records the `checks.md` row. If the orchestrator skips the check, the gap remains.

## 3. Hook

**Single source:** the real hook file in the generated harness (`.claude/hooks/guard-breaker-tests.py`), registered in its `.claude/settings.json` (PreToolUse, matcher `Write|Edit|MultiEdit`). The file is not copied here, to avoid two copies drifting apart.

Behaviour: a write to a path containing `/breaker-tests/` by an `agent_type` outside `{test-breaker, security-breaker}` exits with code 2 (blocked).

Hook behaviour:

- Matcher `Write|Edit|MultiEdit`. MultiEdit's input has `tool_input.file_path` like Edit, so the hook reads it; one selftest case proves it.
- A block on writes to `.claude/settings.json` or `.claude/hooks/` by **anyone** → code 2. Reason: settings are protected only by `deny Edit`, and `Write` has no effective deny.
- **Selftest: 11 cases:** main session → `.claude/settings.json` = 2; `test-breaker` → `.claude/hooks/x.py` = 2; `maker` → `.claude/settings.json` = 2; main session → `api/x` = 0.
- The selftest is unit-level only (it feeds fake input to the hook); it does **not** prove that settings register MultiEdit. So one **real check** runs in a generated harness session: the main session writing `breaker-tests/x` with MultiEdit must be blocked.
- **Consequence:** during the day Claude cannot edit the allow list either. Settings or hook changes are made by the human in another terminal, then `/resume-flow` (12-ops.md §4). The Bash gap (§2) cannot be unit-tested as a hook block; Fix A covers it only as a post-run git detection with a `checks.md` row (04-job-flow.md §4).

`agent_type` equals the agent file name.

**Check before the event, and again in `/preflight`:** the main session writing to `breaker-tests/` must be blocked; `test-breaker` writing there must succeed.

## 4. Compaction hook

- `SessionStart` with matcher `compact`: prints the 5-line handoff from `work/STATUS.md` into the context after a compaction (plus the last log line).
- Status: hypothesis until tested in the generated harness. The hook does not open a new turn by itself; the orchestrator resumes from STATUS and `git log` as 03-lifecycle.md §2b describes.
