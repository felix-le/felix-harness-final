# RUNBOOK — run the harness (one page)

**Felix: this is the only file you need to open in the event folder.** Everything else is for the agents. Harness design lives in `INDEX.md` (map of files 00–16) and the generated `docs/HARNESS-OVERVIEW.md` — open another file only when a step below says so. Questions for the organizers and spec-override traps live in `QUESTIONS.md`.

**You paste three things:** (1) the `.env` content (`MUSE_AI_API`, `GEMINI_AI_API`), (2) the spec at `/start`, (3) the twist at `/twist`. Plus a few short answers: the organizer question at `/preflight`, the repo choice and the brief confirmation at `/start`.

## Make the app folder (prep — the day before, never on event day)

| # | Do | Expect |
|---|---|---|
| 1 | In a git checkout of this repo: `mkdir -p run` | empty `run/` inside the repo (never generate into the repo root) |
| 2 | `python3 harness-files/generate.py --out run && cd run` | `generated 77 files … SHA PASS` · `harness.html + docs/HARNESS-OVERVIEW.md: written` · `harness-files/` copied into `run/` |
| 3 | Re-check: `bash .claude/hooks/selftest.sh` · `node breaker-tests/helpers.selftest.ts` · `python3 tools/make-beginning.py --check` · `python3 tools/make-ending.py --check` · `python3 tools/make-harness-page.py --check` | 11/11, 13/13, PASS ×3 |
| 4 | Open `harness.html` in a browser: the harness, the flow, the work sheet, every agent and its powers. It is static (live progress: `/flow-status`) | — |
| 5 | Keep a copy: `tar -czf ../run-$(cat harness-files/VERSION).tgz -C .. run` | `run-<version>.tgz` in the repo root |
| 6 | Dry-run once in `run-dry/` made the same way (`python3 harness-files/generate.py --out run-dry`, BUILD-HARNESS §3 checks 2, 4, 5, 6, 7): `/preflight`, `/start` → paste the link of an **empty private** test repo, a sample spec, `/twist` with text and with a path. Run the new 1b container-start check (`docker run --rm hello-world`) on the **event machine** (Felix's Mac — Docker works there; the v1 VM is not the event machine and its container failure is a known deviation, not the target) | READY · pushed to the test repo · Part 2 only in `work/` |
| 7 | Pull Docker images, warm npm cache, log in to Claude Code + `gh` (active account `felix-le`), hotspot ready | — |

Optional, prep only: the Claude ⇄ Muse debate with a Gemini judge — in this repo: `python3 harness-files/generate.py --kit debate --out run-debate`, fill `.env` in `run-debate/`, then `/brain-combat <topic>`.

## Event morning (nothing to generate)

| Time | Do | Expect |
|---|---|---|
| 09:15 | `cd run` (inside this repo). **Paste 1:** create `.env` with `MUSE_AI_API=…` and `GEMINI_AI_API=…` (already gitignored) | `.env` present |
| 09:30 | Open `claude`, type `/preflight`. Confirm the `QUESTIONS.md` Part A items (third-party AI allowed? browser/CORS expected? frontend expected? how the submission is run? twist timing/format? when the repo goes public? internet/external APIs?) and record every answer; no answer → the Part A default applies (third-party AI default **no** → Opus reviews alone). Record start usage (5h% + week%) — reading **U0**. If `/preflight` is NOT READY, fix the failed items and re-run it; after the scaffold, if the DB check fails, re-provision per `12-ops.md` §4, then re-run `/preflight` before any job resumes | `PREFLIGHT: READY`, `External AI: …`, `beginning.html` written |
| 10:00 | Type `/start`. No repo question: Felix created the repo and its init commit beforehand (public, or private and made public by him before submitting). **Paste 2:** the spec text or its file path | Harness committed on top of the init commit (with `harness-files/`), spec saved to `work/spec.md`, 1-page brief including every `QUESTIONS.md` Part B override, `>>> NEED YOU: confirm or correct` — **reply to confirm** |

## During the day (you mostly watch)

- The flow runs itself: G1 (design) → build jobs → G2 (twist) → G3 (submit). Answer only `>>> NEED YOU` blocks and judge escalations. Type only in the main window.
- **Twist arrives (Paste 3):** type `/twist <text>` or `/twist <file path>`. Sealed format is fine — only Part 2 (the twist text) is saved; Part 3 (grading hints) never reaches any agent.
- **Fixed times:** 16:30 feature freeze · 17:30 no new T1 jobs (twist T1 may start until 17:30) · 18:15 docs only · 19:00 stop, no pushes after.
- **Optional landing page (docs step, ~17:00):** the orchestrator asks once whether to make a static `docs/landing.html` to test the backend via its endpoints (What/How + copy-paste curl). Default **no**; no backend changes, no new endpoints; dropped if it threatens 18:15.
- **Usage readings:** U0 start · U3 end. At 70% the harness switches planner/judge to Sonnet by itself.
- **Stuck?** Open `work/STATUS.md` first (where the flow is), then `INDEX.md` for the rule file. Compaction is automatic — never type `/compact`.

## End of day

| # | Do | Expect |
|---|---|---|
| 1 | After `ALL DONE`: check `ending.html` was written | Run summary page |
| 2 | Record end usage — reading **U3** | — |
| 3 | Verify `docker compose up` starts the app clean | `/health` 200 |
| 4 | Export chat logs to `chat-logs/`, check no `.env`/key anywhere, **you** switch the repo to public, submit the repo link | Tag `submission` on the G3 commit |

## Known risks (honest list)

- `effort: medium/low` in agent frontmatter is **hypothesis** (untested) — core keeps `effort: high` only on architect + judge, omits it elsewhere.
- The usage token proxy calibration is **hypothesis** — measured per run in `work/usage-log.md`.
- Generation is deterministic (`generate.py`) and BUILD §3 checks 1, 3, 8 pass on a clean folder (ran). Checks 2, 4, 5, 6, 7 are unproven until the dry-run (prep step 6).
- Practice run `antler-medina-app-1203` ran on harness **1.0.0** (BUILD-REPORT 2026-12-03 10:30, source commit unknown), **not 1.1.0**. For 1.0.0 it proved: preflight READY (hook 11/11), `/start` private repo + harness commit, G1/G2/G3 SUBMIT, clean-clone `docker compose up` health 200, breaker 460/0/0 + security 191/0/0 + maker 110/0/0, parallel makers, sealed twist Part 2 only, chat logs exported and redacted, resume as s2 after the 5-hour limit hit.
- That run did **not** prove the 1.1.0 changes: Sonnet planner/judge cost, mandatory token proxy at every boundary (scribe ran once; `usage-log.md` has only U0/U3, UT1/UT2 and UX stop/reset times missing), full-suite max 2 (run did ≥12), doc-review max 2 per run (run did 5), README Try-it curl (0 in run), ALL DONE banner (run `ending.html` is the old light theme, no ALL DONE), `work/INDEX.md`, G3 reuse allowlist.
- Still open before the event (`14-preflight-checks.md` §1): #1/#22/#33 real hook `agent_type` / MultiEdit block in a live session, #19 resume with UX entry first, #21 Gemini timeout fallback (timed out at G1/G2 in the run), #32 token proxy 70% trigger, #34 compaction handoff — plus a 1.1.0 dry-run (prep step 6) in a second folder.
