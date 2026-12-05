# Metrics

Generated at G3 from `work/STATUS.md`, `work/checks.md` and `work/breaks/break-*.md`.

<!-- Fill every row below from its source, or delete the row. An empty top table is a doc-review FAIL (stale-state check). -->

| Metric | Value |
|---|---|
| Requirements (R) | 197 (R1–R145 base, R146–R172 twist 1, R173–R197 twist 2; `work/requirements.md`, `work/twist-delta-*.md`) |
| Jobs (T1 / T2 / T3) | 33 merged: J1–J34 except J26 (J34 is this final docs job; counted from `git log`) of 34 numbered (base 15, twist 1 7, twist 2 8). Base plan: T1 13 (J1–J13), T2 1 (J14), T3 1 (J15). Twist 2: T1 4 (J22, J23, J24a, J25), T2 4 (J24b1, J24b2, J25b, J27). Twist 1 tiers not recorded in this source: — . J21 breaker profile part not run (step 7 owner). Extra: J28 doc fixes merged (3cc6f8a); J29 webhook attempt-cap test merged (cb6d1e6, 537/537, ran); J30 doc fixes round 2 merged; J31 webhook worker fix, J32 test DB isolation, J33 docs merged; J34 final docs |
| J29 | Maker test `tests/webhook-attempts.test.ts`: 5-attempt cap with 3 workers and lease expiry; closes X52 (ran, cb6d1e6, 537/537) |
| Breaker rounds | 54 entries in `work/breaks/` (`ls work/breaks | wc -l`: 53 break-*.md incl. G3 test and security, plus inv-I2.md) (security + test per job, step 7 full and short, twist 2 breaks) |
| Defects found by breakers | 9 product defects logged and fixed (from `work/logs/`): J2 deep JSON 500, J11 deep JSON 500 (BRK-1), J9 F1, J8 F1, J13 F1, J17a F1 HIGH and F2, J20 deadlock and refund-race 500. Not counted: test-only failures, guard-proof catches, decisions. Exact count from the break files: — |
| Guard proofs run | — (not counted from one source). J1–J3 guard proofs NOT RUN (step 7 owner). Known not detected: step 7 refund lock (PK masks it), J22 lock removal (not black-box detectable) |
| Escalations to the human | 0 judge escalations (G1, G2, G2 twist 2). Human interventions logged: Gemini HTTP 402 resolved (11:41), account switch (12:25), organizer emphasis on roles (13:03), freeze moved 16:30 → 17:30 (14:55) |
| Timebox overruns | 0 (`work/STATUS.md` Overruns field) |
| Time per step | See `docs/TIMELINE.md`. Key steps (ET): G1 11:21 · build J1 11:35 · twist 1 received 13:03 · G2 twist 1 13:18 · twist 1 done 14:36 · step 7 full 14:42 · twist 2 received 14:53 · G2 twist 2 15:03 · twist 2 jobs 15:14–16:02 · step 7 short 15:59–16:04 · docs 16:05–16:07 · doc review 1 16:08. Later steps (G3 reruns, doc reviews 2 and 3, J31–J34) are not in `docs/TIMELINE.md` (last row 16:08), so no times are claimed for them: — |
| Time per job (T1 / T2 / T3, vs timebox) | — for all jobs except J22: ~15 min logged (`work/logs/20261205-1452_2.0.0_s4.md`) vs 40 min hard cap (`work/plan.md` order 1). Other timeboxes not logged |
| Tokens (total, and average per new maker) | 208,534,776 total (input + cache write + cache read + output), output 2,329,740; 46 maker runs, average 1,264,549 per maker. Source: `tools/usage-report.py` (ran), window from 15:50Z; includes subagents |
| Capacity: assumed vs measured p95 | Assumed: `CAPACITY.md` §4 (p95 < 300 ms sustained, < 1 s spike; spec target 500 ms). Measured: 1.2–53.1 ms over 17 measurements, 0 × 5xx (`work/raw/J14-perf.txt`, ran). Ledger p95 NOT RUN (route not present at J14) |

## Claude usage

Shows what one run costs in Claude usage, and whether a 9-hour day fits the plan limits.

**Tokens and sessions (automatic).** After G3, run:

```
python3 tools/usage-report.py . --since <start time, ISO, UTC>
```

Paste its output below. It reads Claude Code's own session logs (main sessions and every subagent), read-only.

Output of `python3 tools/usage-report.py . --since 2026-12-05T15:50Z` at 17:46 ET (22:46 UTC), after G3 SUBMIT (U3; tier ran, from the tool):

## Claude usage (from session log files)

- Log folder: `/Users/mc.vietanhicloud.com/.claude/projects/-Users-mc-vietanhicloud-com-Downloads-git-felix-harness-final-run`
- Window: 2026-12-05T15:50:00.798Z → 2026-12-05T22:46:32.971Z (since 2026-12-05T15:50:00+00:00)
- Main sessions: 3 · Subagent runs: 149
- Total tokens: 246,015,457 (output 2,654,085)
- Maker runs: 52 · Average tokens per maker: 1,192,070

| Agent | Runs | Msgs | Input | Cache write | Cache read | Output | Total |
|---|---|---|---|---|---|---|---|
| main (orchestrator) | 3 | 506 | 1,342 | 1,863,458 | 120,310,791 | 305,697 | 122,481,288 |
| maker | 52 | 776 | 1,566 | 4,304,028 | 56,881,430 | 800,632 | 61,987,656 |
| test-breaker | 44 | 861 | 1,734 | 2,154,555 | 36,504,415 | 643,536 | 39,304,240 |
| security-breaker | 24 | 259 | 518 | 859,009 | 7,214,890 | 269,193 | 8,343,610 |
| scribe | 6 | 73 | 146 | 325,132 | 3,307,936 | 126,619 | 3,759,833 |
| judge | 5 | 51 | 102 | 434,057 | 2,539,900 | 126,535 | 3,100,594 |
| planner | 6 | 42 | 84 | 511,307 | 2,121,397 | 212,690 | 2,845,478 |
| architect | 4 | 53 | 106 | 308,971 | 2,174,582 | 90,887 | 2,574,546 |
| general-purpose | 2 | 12 | 24 | 130,016 | 505,098 | 13,696 | 648,834 |
| twist-handler | 2 | 14 | 32 | 112,180 | 365,337 | 40,035 | 517,584 |
| doc-reviewer | 3 | 17 | 34 | 79,972 | 263,535 | 11,807 | 355,348 |
| reader | 1 | 3 | 6 | 43,579 | 40,103 | 12,758 | 96,446 |

| Model | Msgs | Input | Cache write | Cache read | Output | Total |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 547 | 1,426 | 2,147,215 | 121,957,361 | 364,559 | 124,470,561 |
| claude-sonnet-5-5 | 2,046 | 4,122 | 8,653,917 | 106,964,117 | 2,162,907 | 117,785,063 |
| claude-haiku-5-5 | 73 | 146 | 325,132 | 3,307,936 | 126,619 | 3,759,833 |
| <synthetic> | 1 | 0 | 0 | 0 | 0 | 0 |

| Session | Msgs | Input | Cache write | Cache read | Output | Total |
|---|---|---|---|---|---|---|
| 219bbb20-e049-437b-8a8a-5f30080356c0 | 1,506 | 3,240 | 6,862,646 | 144,027,146 | 1,721,316 | 152,614,348 |
| 71975c3c-f127-44be-9eb7-fa5d3f05e2d3 | 1,111 | 2,352 | 4,091,491 | 86,540,362 | 902,374 | 91,536,579 |
| 068b5f40-7e76-4981-b03f-6cb8b3dcc516 | 50 | 102 | 172,127 | 1,661,906 | 30,395 | 1,864,530 |

Total = input + cache write + cache read + output. Cache read is billed at a much lower rate than input. Level: ran.

**Plan limits (by hand).** The script cannot see these. The flow asks the human for usage twice per run (U0, U3); the `scribe` fills this table and `work/usage-log.md`.

| Point | Real time | 5-hour limit used % | 5-hour resets at | Weekly · all models used % |
|---|---|---|---|---|
| U0 (before step 1) | | | | |
| U3 (after G3) | 17:46 ET (22:46 UTC) | not given (human not asked; token proxy ≈ 432 seed points since 15:50 UTC, not a %) | not given | not given |
| UX (a limit was hit: when, what stopped; reset time of both limits) | | | | |

**Verdict:**
- Highest 5-hour % seen: not given (U0 and U3 not read from the human; token proxy ≈ 432 seed points since 15:50 UTC, not a %; U3 − U0 not computable). Did a 5-hour reset happen during the run: not given. Above ~80% before a reset means the real day will likely hit the limit.
- Weekly share of one run (after G3 − before `/start`): not given (no weekly reading at U0 or U3).
- If at risk: fewer parallel makers, or a lighter model for breakers / doc-reviewer.
