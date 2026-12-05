---
description: Continue the flow in a new orchestrator session. Reads STATUS and git state, reports in 5 lines, then continues without asking.
---

# /resume-flow

1. Read `CLAUDE.md`, `.claude/skills/flow/SKILL.md`, `work/STATUS.md`, `docs/CONTRACT.md`, and the last 20 lines of the newest file in `work/logs/`.
2. Run `git status --short`, `git log --oneline -5`, `git branch --show-current` (must be the base branch in STATUS) and `git worktree list` (job worktrees still open = parked or unfinished jobs; STATUS says which).
3. Uncommitted changes from an unfinished job: do not keep them blindly. Restart that job with a NEW maker from its job file, then discard the old changes only after the new maker passes.
4. Start a new log file `work/logs/YYYYMMDD-HHMM_2.0.0_s<n+1>.md` (n = highest session number so far). First line: `resumed from s<n> at step <x>, job <y>`.
5. Print the 5-line handoff (`.claude/skills/flow/DISPLAY.md` §1) from the STATUS fields **Job, Gate, Last green commit, Next fixed time**: step and job, last gate result, last green commit (check it against `git log`), open escalations, time left until the next fixed time. If STATUS disagrees with git, trust git and fix STATUS first.
5b. If the previous session stopped because `.claude/settings.json` or `.claude/hooks/` needed a change (the hook blocks every agent), check that the human made it, then continue.
5c. **If the previous session stopped on a usage limit:** FIRST write the `UX` entry via the scribe (time hit from `date`, both reset times via one `>>> NEED YOU`, tokens at hit from `tools/usage-report.py`) — before any job restarts (`SKILL.md` §8). If the human refuses the numbers, the scribe records the token-proxy estimate instead.
6. If a usage reading is due (`SKILL.md` §8: U3 at the end), run it now.
7. Continue the flow from the recorded step, including a pending architect review or a twist (`TWIST.md`). Do not ask the human anything that the flow does not require.
