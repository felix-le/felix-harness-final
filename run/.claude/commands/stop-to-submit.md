---
description: Stop mid-day and submit what exists. Human-only; pauses all build work, writes a DONE / NOT DONE summary, runs the submit layout check, commits, pushes, tags submission.
---

# /stop-to-submit

Trigger: the human types `/stop-to-submit`. Human-only — the orchestrator never self-triggers it.

1. Pause all build work immediately. Never start new work. Never wait for a running job to finish cleanly — a half-finished job stays uncommitted on its branch and is listed as NOT DONE.
2. Write a DONE / NOT DONE summary into `work/STATUS.md`: one row per job/gate with DONE / NOT DONE, the last green commit, current test counts (maker + kit), any known open defect.
3. Run `python3 tools/check-layout.py --phase submit` and record the result in `work/STATUS.md`.
4. Commit everything on the current branch (no new code; docs-only commit if needed for the summary), then push, so the judges have the repo link.
5. Tag `submission` on the last green commit and push the tag.
6. Report back in one line: what was submitted, what is NOT DONE, the repo link.
