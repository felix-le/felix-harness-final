# harness-files — index

**What this is:** the generic core for the event day. It defines how the orchestrator builds, verifies, and submits one backend app from a same-day spec and a mid-day twist.

**Shape:** files `00`–`16` + `cards/` + `BUILD-HARNESS.md` + `RUNBOOK.md` + `QUESTIONS.md` + `generate.py` + `VERSION` + `harness/` + `kit/` only. This is the only source folder of the repo; everything else is generated from it. **Felix: open `RUNBOOK.md` only.**

## Files

| File | What |
|---|---|
| 00-event.md | The event, timing, roles, and public outputs — see 00-event.md §1 |
| 01-principles.md | Core principles; explicit spec/twist text beats a core default — see 01-principles.md §1 |
| 02-agents.md | Agent team, models, output caps, and diet — see 02-agents.md §2 |
| 03-lifecycle.md | Day lifecycle and gates G1–G3 — see 03-lifecycle.md §1 |
| 04-job-flow.md | Rhythm of one job, merge rule, parallel cap, breaker caps — see 04-job-flow.md §1 |
| 05-verify.md | How a claim is proven; breaker kit and excerpt rule — see 05-verify.md §1 |
| 06-judge-rules.md | Judge approval rules at gates — see 06-judge-rules.md §1 |
| 07-stop-rules.md | Stop rules including the 70% switch — see 07-stop-rules.md §1 |
| 08-stack-scaffold.md | Stack and scaffold recipe — see 08-stack-scaffold.md §2 |
| 09-security.md | Security checklist — see 09-security.md §1 |
| 10-load.md | Correctness under load, defaults table — see 10-load.md §0b |
| 11-docs-evidence.md | Documentation and evidence set — see 11-docs-evidence.md §1 |
| 12-ops.md | Operations; spec intake, readings, commands — see 12-ops.md §2 |
| 13-enforcement.md | Enforcement rows for isolation, proxy, and hooks — see 13-enforcement.md §1 |
| 14-preflight-checks.md | Real checks that gate the start — see 14-preflight-checks.md §1 |
| 15-twist-plan.md | Twist handling, Part-2-only isolation, delta merge — see 15-twist-plan.md §1 |
| 16-progress-display.md | Progress display and status line — see 16-progress-display.md §1 |
| cards/INDEX.md | Trigger cards index — see cards/INDEX.md §1 |
| cards/C1-identity.md | C1 identity and access — see cards/C1-identity.md §1 |
| cards/C2-contention.md | C2 contended resource — see cards/C2-contention.md §1 |
| cards/C3-state-time.md | C3 state and time — see cards/C3-state-time.md §1 |
| cards/C4-collections.md | C4 collections and listing — see cards/C4-collections.md §1 |
| BUILD-HARNESS.md | Authoritative generator for the generated harness from md only — see BUILD-HARNESS.md §0 |
| RUNBOOK.md | One-page operator runbook for Felix: generate, preflight, start, twist, submit |
| QUESTIONS.md | Part A: questions Felix asks the organizers on the day. Part B: spec-override traps the reader answers from the spec before G1 (CORS, auth, error shape, …) |
| generated-code.md | Generation source: every non-md harness file byte-exact in fenced blocks |
| generated-templates.md | Generation source: every md harness file verbatim in fenced blocks |
| SHA256SUMS | Expected SHA-256 of the 71 generated files for the current VERSION |
| generate.py | Stdlib generator: `--out .` app harness into the repo (or `<dir>`), writes `harness.html` + `docs/HARNESS-OVERVIEW.md`, `--kit debate` debate kit, `--freeze` SHA list |
| VERSION | Harness version label (used in log names and commit messages, never in folder names) |
| kit/debate.md | Optional prep-only kit: Claude ⇄ Muse debate with a Gemini judge |

## Coverage

G1–G13/F1–F11/S1–S15 applied, S1-model deferred per Q2=A session-model-only. Gemini feedback v1+v2+v3 applied (F1–F8, TS1/TS2/TS4; TS5 rejected per v3 Q16). Core-final-only plan (Claude ⇄ Muse, Gemini judge, 2026-12-03) applied; the debate and older history are in git tag `pre-cleanup-2026-12-03`. Presentation redesign (2026-12-03): README live-status block updated in real time, dark card theme for beginning/ending HTML, HARNESS TL;DR + gate subsections. Step bar (2026-12-03): 11-segment progress bar in the status line and flow map (16-progress-display.md §1b). Practice-run upgrades (2026-12-03, `improvement-next.md`): P0-1..P0-6 + Sonnet planner/judge (Felix defaults (a)) applied; P1-1..P1-4, P2-1, P2-3 applied; P2-2 (work/INDEX.md) deferred. **v1.1.0 (2026-12-03, Claude ⇄ Muse, Gemini 4 Neon review, Muse decided):** rate-based token proxy with baseline reset at UX resume + real hit time; soft caps measured per agent type (honest tier); G3 reuse = allowlist diff incl. working tree, `@<sha>` on green full-suite rows; single `Verdict:` line read by the ending banner (4-case `--check`); P2-2 `work/INDEX.md` by the scribe; Try-it per C1 mode; app started before doc-review; doc-reviewer Bash limited to curl/compose ps; stale 70% lines fixed; G2 deep re-break defined.

## How to use harness-files at the event

1. Open a new session with only `harness-files/*.md` + `cards/*.md`.
2. Build the generated harness per BUILD-HARNESS.md §0–§3, then apply §4 and keep all checks passing.
3. Intake the spec per 12-ops.md §2, then run the day per 03-lifecycle.md §1 and 04-job-flow.md §1.
4. Prove work per 05-verify.md §1, 09-security.md §1, and 10-load.md §0b; gate per 06-judge-rules.md §1 and 07-stop-rules.md §1.
5. Handle the twist per 15-twist-plan.md §1; record per 11-docs-evidence.md §1 and display per 16-progress-display.md §1.
