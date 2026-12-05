# Metrics

Generated at G3 from `work/STATUS.md`, `work/checks.md` and `work/breaks/break-*.md`.

<!-- Fill every row below from its source, or delete the row. An empty top table is a doc-review FAIL (stale-state check). -->

| Metric | Value |
|---|---|
| Requirements (R) | |
| Jobs (T1 / T2 / T3) | |
| Breaker rounds | |
| Defects found by breakers | |
| Guard proofs run | |
| Escalations to the human | |
| Timebox overruns | |
| Time per step | |
| Time per job (T1 / T2 / T3, vs timebox) | |
| Tokens (total, and average per new maker) | |
| Capacity: assumed vs measured p95 | see `CAPACITY.md` §4 |

## Claude usage

Shows what one run costs in Claude usage, and whether a 9-hour day fits the plan limits.

**Tokens and sessions (automatic).** After G3, run:

```
python3 tools/usage-report.py . --since <start time, ISO, UTC>
```

Paste its output below. It reads Claude Code's own session logs (main sessions and every subagent), read-only.

| Metric | Value |
|---|---|
| Main sessions (incl. `/resume-flow` restarts) | |
| Subagent runs (maker / breakers / other) | |
| Total tokens · output tokens | |
| Tokens by agent type (top 3) | |
| Average tokens per maker | |

**Plan limits (by hand).** The script cannot see these. The flow asks the human for usage twice per run (U0, U3); the `scribe` fills this table and `work/usage-log.md`.

| Point | Real time | 5-hour limit used % | 5-hour resets at | Weekly · all models used % |
|---|---|---|---|---|
| U0 (before step 1) | | | | |
| U3 (after G3) | | | | |
| UX (a limit was hit: when, what stopped; reset time of both limits) | | | | |

**Verdict:**
- Highest 5-hour % seen: __ % (at __). Did a 5-hour reset happen during the run: __. Above ~80% before a reset means the real day will likely hit the limit.
- Weekly share of one run (after G3 − before `/start`): __ %.
- If at risk: fewer parallel makers, or a lighter model for breakers / doc-reviewer.
