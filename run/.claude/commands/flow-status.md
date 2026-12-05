---
description: Show where the flow is right now. Read-only; changes nothing.
---

# /flow-status

Read `work/STATUS.md`, the last 10 lines of the newest file in `work/logs/`, and `git log --oneline -3`. Change nothing, start no agent.

Print, following `.claude/skills/flow/DISPLAY.md`:
1. The flow map (§2) with ✓ on finished steps and ▶ on the current one, plus the full labelled step bar (§1b).
2. The status line (§1 row 1), with the compact step bar (§1b) before the status fields.
3. What runs now (step, job, tier, minutes used / timebox) and what comes next.
4. Anything waiting on the human, as a `>>> NEED YOU:` block, or "nothing waits on you".
5. The next fixed time and the minutes left until it.
