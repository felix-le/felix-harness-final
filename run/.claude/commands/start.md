---
description: Start the whole build from work/spec.md. Runs steps 1-9 of the flow without asking, except for judge escalations. Never creates a repo and never asks for one: Felix creates the repo and its init commit beforehand.
---

# /start

Precondition: the harness was generated into this folder from the repo root (`python3 harness-files/generate.py --out run`, which also writes `.gitignore` and copies `harness-files/` in), and `/preflight` said READY. `harness-files/` stays in the repo and is committed with the harness. The spec is NOT pre-saved: `/start` asks for spec text or a file path and saves it to `work/spec.md` (step 5).

## 0. Set up (no questions)
1. Read `CLAUDE.md` and `.claude/skills/flow/SKILL.md` completely.
2. **Repo check (no questions, no repo creation):** Felix creates the repo and its init commit beforehand — `/start` NEVER creates a repo, NEVER runs `git init`, and NEVER asks for a repo link. Verify, and STOP with the fix if any check fails:
   - `git rev-parse --is-inside-work-tree` prints `true` (else: this folder is not inside a git repo — Felix creates the repo first, then generates the harness into it).
   - `git rev-parse HEAD` succeeds (else: no init commit yet — Felix commits the init first).
   - `git remote get-url origin` prints a URL (else: no remote — set one with `git remote add origin <repo-url>`). The repo can belong to anyone; it does not have to be felix-le.
   - Print the current GitHub account: `gh api user --jq .login` (and `gh auth status` shows who is Active). Any account works — it does not have to be `felix-le`, so a judge can run the harness on their machine. If not logged in, print that and continue; a push fails later with a clear error. This check never stops the run.
   - Never change the repo's visibility yourself; if it is private, only the human makes it public, right before submitting.
3. **Harness commit.** Stage the harness (including `harness-files/`, `harness.html`, `docs/HARNESS-OVERVIEW.md`, `docs/agents.html`, `docs/flow.html`), run the `.env` gate below, then commit the harness alone on top of the human's init commit: `chore: harness 2.0.0`.
   - **`.env` gate (before the harness commit):** `test -f .gitignore && git check-ignore -q .env` must exit 0, **and** `git diff --cached --name-only | grep -x .env` must print nothing. If either fails: STOP, do not commit, print the fix (re-generate `.gitignore`: `python3 harness-files/generate.py --out . --force`, `git rm --cached .env`). Never read or print `.env`.
4. Create `work/STATUS.md` from `work/templates/STATUS.md` and the first log file `work/logs/YYYYMMDD-HHMM_2.0.0_s1.md` (time in ET: `TZ=America/Toronto date +%Y%m%d-%H%M`). Copy the summary line of the newest `work/logs/*_preflight.md` (READY/NOT READY, `External AI`, `Muse API`, `Gemini API`) into the s1 log and into STATUS.
4b. **Base branch.** `main`. Write it to STATUS `Base branch`. Everywhere in the flow, "`main`" means this base branch. Write `run_start` (ET, from `date`) to STATUS: the elapsed clock counts from it.
4c. **Record files.** Before the first job, the scribe creates the record files: copy from templates (never hand-write) `work/checks.md` (from `work/templates/checks.md`), `work/INDEX.md` (from `work/templates/INDEX.md`), and `LICENSE` at the repo root (from `work/templates/LICENSE`); create `work/usage-log.md` with the calibration header (scribe agent, usage-log rule — there is no template for it). Each creation is one line in STATUS.
5. **Spec intake.** Ask: `Paste spec text or file path`. Text → save verbatim to `work/spec.md`; path → copy bytes verbatim (no reformat/trim). Record source + SHA-256 in `work/STATUS.md`. Ask once, with QUESTIONS Part A: `May work/spec.md be public?` Record the answer in `work/STATUS.md`. `no` → append `work/spec.md` to `.gitignore` **before the first `work/` commit**; the scribe writes one `docs/DECISIONS.md` row recording the organizers' refusal. No answer by submission time → commit `work/spec.md` (the spec was given openly to every participant) and the scribe writes one `docs/DECISIONS.md` row at submit: `work/spec.md committed: no answer on publishing arrived by submission time; remove in one commit if the organizers object`. Non-product text → print `>>> NEED YOU: The input does not look like a product/API spec. Paste the spec text or a valid file path` and stop: do NOT create `work/spec.md`, do NOT write a SHA, do NOT commit, do NOT start `reader`. Then commit `work/`: `docs: spec and flow records`. Push. Run `reader` on `work/spec.md` → `work/requirements.md`, write a 1-page brief (including the QUESTIONS Part A organizer answers and every Part B override) and print `>>> NEED YOU: confirm or correct`. Wait for the human's reply — the orchestrator cannot wake itself after 5 minutes, so it never auto-proceeds.
6. Run usage reading U0 (`.claude/skills/flow/SKILL.md` §8) before step 1.
7. Print the flow map (`DISPLAY.md` §2).

## 1. Run the flow
Follow `.claude/skills/flow/SKILL.md` §1 step by step, from step 1 (reader) to step 9 (G3). After every step: update STATUS (Job, Gate, Last green commit, Next fixed time), append the log line, commit and push.
- Step 3 (design + G1): planner → **architect** review (10–15', `work/reviews/arch-review-G1.md`; Muse + Gemini if `External AI: allowed`, else Opus) → planner fixes → judge. The twist arrives through `/twist <text>` (`.claude/commands/twist.md`, `TWIST.md`).
- Step 2: the planner selects the trigger cards (`cards/INDEX.md`) and writes the domain pack `work/domain/` before the architect and the judge see the plan.
- **Context:** automatic compaction (`SKILL.md` §3c). Write STATUS and commit it on the base branch at every job/gate boundary (and before parking for a twist); `work/jobs/<n>.md` holds mid-job state. Never stop for `/compact`; only if the flow stalls after a compaction, print the fallback NEED YOU block. Open a new session after the delta jobs merge, not right after G2.
- **Branches:** every job on its own branch + worktree, squash-merged to `main` after its breakers (`SKILL.md` §3a). Show the branch in the status line.
- **Early finish** (build done before 16:30, fixed times still hold): (1) break deeper: full attack-case list and the framework tests, add cases for items without their own test, one log line per round; (2) docs: CAPACITY §4 numbers, ADR, HARNESS, README; (3) stop. No features beyond the spec. Check usage each round; near the limit, stop where you are.

## 2. Talking to the human
- Only at a gate with `ESCALATE` lines, or a stop rule that says escalate.
- Show at most 3 questions in a `>>> NEED YOU:` block, each with the default you will use.
- Wait for the human's reply. The orchestrator cannot wake itself after 5 minutes, so it never auto-proceeds on a timer. When the human replies (or a wait is noted), record the decision in `docs/DECISIONS.md` and continue.

## 3. End
Before G3, run the pre-G3 checklist (`JUDGE-RULES.md` §10). At G3 `SUBMIT`: tag `submission`, push the tag (with the current gh account), print the `ALL DONE` block (`DISPLAY.md`) with the repo URL, then run cleanup (`SKILL.md` §10).
