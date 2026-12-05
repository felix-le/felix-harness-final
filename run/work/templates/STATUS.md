# STATUS

| Field | Value |
|---|---|
| Harness | 2.0.0 |
| Base branch | main |
| Branch | main (the running job's `job/J<n>-<slug>`, shown as `br` in the status line) |
| Worktrees open | none (parked / running job worktrees) |
| run_start | — (ET, from `date` at `/start`; the elapsed clock counts from it) |
| Cards | — (C1 mode + others, set at G1) |
| Session | s1 |
| Step | 0 setup |
| Gate | — |
| Job | — / — (tier T1 / T2 / T3) |
| Timebox | —' / —' |
| Next fixed time | 10:45 G1 deadline |
| Open escalations | none |
| Last green commit | — (must match `git log`) |
| External AI | not allowed (default) / allowed (organizer gate D1, settled at `/preflight` 09:30) |
| Muse API | ON / OFF (key present; used only when External AI is allowed) |
| Gemini API | ON / OFF (key present; used only when External AI is allowed) |
| Last compaction | — (time; resumed from STATUS) |
| Overruns | 0 |
| Stops outside gates | 0 |
| run_start_utc | — (set at U0) |
| last_usage_reading | — (U0 / U3) |
| Usage limit (UX) | — (time hit, reset time of both limits) |

Update **Job, Gate, Branch, Last green commit, Next fixed time** on the base branch: at every job/gate boundary, and in the squash-merge commit of every job. Never on a job branch.

## Self-corrections
| Time ET | What was wrong | What changed |
|---|---|---|
