# STATUS

| Field | Value |
|---|---|
| Harness | 2.0.0 |
| Base branch | main |
| Branch | main (the running job's `job/J<n>-<slug>`, shown as `br` in the status line) |
| Worktrees open | none (parked / running job worktrees) |
| run_start | 10:50 ET (2026-12-05) |
| Cards | C1 roles, C2, C3, C4 (draft, G1 pending) |
| Session | s1 |
| Step | 3 G1 conditions (planner) |
| Gate | G1 CONDITIONAL APPROVE (5 conditions) |
| Job | — / — (tier T1 / T2 / T3) |
| Timebox | —' / —' |
| Next fixed time | 10:45 G1 deadline |
| Open escalations | none |
| Last green commit | ad43d1c |
| External AI | allowed (organizer gate D1, human at /preflight) |
| Muse API | ON |
| Gemini API | ON |
| Last compaction | — (time; resumed from STATUS) |
| Overruns | 0 |
| Stops outside gates | 0 |
| run_start_utc | 2026-12-05T15:50Z (U0 not asked: human said ask only for things outside the spec; token proxy used) |
| last_usage_reading | — (U0 / U3) |
| Usage limit (UX) | — (time hit, reset time of both limits) |

Update **Job, Gate, Branch, Last green commit, Next fixed time** on the base branch: at every job/gate boundary, and in the squash-merge commit of every job. Never on a job branch.

## Self-corrections
| Time ET | What was wrong | What changed |
|---|---|---|

## Run facts
- Spec source: Build-spec.md (copied verbatim to work/spec.md), SHA-256 875eae1e51136ddd0a2c3cb395af9089b71d0304ab9d6177900a9a4894957493
- Spec public?: not asked (human: ask only outside spec); default = commit work/spec.md at submit + DECISIONS row
- Human instruction at /start: the spec holds all requirements; ask only for things outside the spec. Brief "confirm or correct" waits are skipped on that instruction.
- Repo root = parent of run/. Decision (human 10:5x): root wrapper — root docker-compose.yml includes run/, root README/HARNESS/DECISIONS point into run/.
- Decision (human): first commit 7ade3c6 dated 10:44:33 ET (pushed 10:46:57) kept as is; no force-push.
- Preflight 20261205-1049: PREFLIGHT: READY · External AI: allowed · Muse API: ON · Gemini API: ON
- 10:51 created work/checks.md (copied from work/templates/checks.md)
- 10:51 created work/INDEX.md (copied from work/templates/INDEX.md)
- 10:51 created LICENSE at run/ root (copied from work/templates/LICENSE)
- 10:51 created work/usage-log.md (calibration header + token-proxy row at run_start, tier hypothesis; U_base not given so implied % not given)
