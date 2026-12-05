# 07 — Stop rules

**In short:** between gates the flow runs without stopping. The table lists the only moments it must stop or change course.

| Trigger | Action |
|---|---|
| **Timebox over** (Q116) | Stop the job, write STATUS. The orchestrator splits the job or gives it to a new maker with the failure context. Second overrun → escalate. Warn at 80% of the timebox (16-progress-display.md §1) |
| **Same breaker failure 3 rounds** (Q114) | Decision card. The judge picks, **except for security or invariant issues** → escalate |
| **New package needed** (Q115) | In the approved list → judge. Outside → escalate |
| **Maker test vs breaker test conflict** (Q117) | The CONTRACT decides; whoever is wrong fixes it. If the CONTRACT is silent, the judge decides and updates the CONTRACT |
| **Agent API or network error** (Q148) | Retry at most twice, then escalate |
| **Empty or placeholder agent reply** | Trust it only if the result file passes the check in 04-job-flow.md §4; otherwise run a new agent |
| **No new log line for 10'** | Print the stall warning (16-progress-display.md §1). Check the running agent is alive; dead → start it again (max 2 times) |
| **Automatic compaction** | Not a stop. Resume from STATUS and `git log` as 03-lifecycle.md §2b says |
| **Usage near / at the limit** (Q147) | 60% → warn. **70% → architect drops to Sonnet** (planner and judge already run Sonnet), breakers run one after another. Between human readings the token proxy (12-ops.md §4) triggers the same switch; never wait for a reading. Still out → commit (already done per job), write STATUS + a `UX` entry (time hit, reset time of both limits), wait for the reset, new session → `/resume-flow` (UX entry first on resume, 12-ops.md §4). Fixed times never move |
| **Muse / Gemini API error** (no key, 401, 404, 429 after 2 tries, over 120 s) | The flow does not stop: the architect skips that reviewer; if none answered it reviews with Opus and logs `architect: fallback Opus` (02-agents.md §6), unless a practice run forbids the fallback |

## Decision card

```
Problem: <one sentence>
Tried: <fix rounds, links to breaker reports>
A. Fix again: <how, time estimate>
B. Drop this behaviour: record in DECISIONS, impact
   (B is NOT allowed when the defect touches security or an invariant of a done R, Q27)
C. Escalate to the human
Judge picks: <A/B/C> — rule applied: <...>
```

## Hard deadlines

See 03-lifecycle.md §3: 16:30, 17:30, 18:15, 19:00.
