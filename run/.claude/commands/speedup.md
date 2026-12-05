---
description: Trade scope for time when the day runs short. Human-only; asks once to confirm, then cuts non-essentials. Never cuts the spec, gates, green commit or push.
---

# /speedup

Trigger: the human types `/speedup`. Human-only — the orchestrator never self-triggers it.

1. Ask exactly once: `Are you sure you want to speed up? This cuts non-essentials and reduces later steps.` Proceed only on confirmation. A "no" ends the command with no change.
2. Cut, in this order (what to cut is decided by the AI at runtime — there is no fixed protected list beyond the never-cut line):
   - never cut: the spec's acceptance criteria, any gate verdict, the final green commit, the push.
   - Cut first: second doc-review rounds, extra docs polish, the walkthrough re-run, load-test repetitions beyond the first green run.
   - Cut next: the architect review on later gates — keep G1's — the security-breaker on T2/T3 jobs, the full-break second run.
   - Cut last: twist jobs — only if the twist itself is unfinished, never cut a started twist job halfway; finish it or drop it whole, and say which.
   - Cut T3 scope first, then T2 scope. Never cut T1.
3. State in one line what was cut and the new expected finish time, e.g. `Cut: doc-review round 2 + load re-run. New finish ~18:40.`
4. Record: append the cut list + new finish to `work/STATUS.md` and add one decision row to `docs/DECISIONS.md`, so a later reader knows what was dropped and why.
