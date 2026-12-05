---
description: The organisers' twist arrived. Usage - /twist <the twist text or a file path>. Saves Part 2 only, parks the running job, and runs the G2 path (twist-handler → architect → G2 judge → planner → delta jobs). Works at any moment of the run.
---

# /twist

The twist text is: $ARGUMENTS

Follow `.claude/skills/flow/TWIST.md` §3 exactly. In short:

1. **Save** verbatim to `work/twist-<n>.md` (n = next number): accept pasted text or a file path. Sealed-twist format (cover + twist text + grading hints): save **Part 2 (twist text) only**; Part 3 never reaches any agent or any `work/` file. Plain text with no Part markers: save the whole text. Only 2 parts (cover + twist text): strip Part 1, save Part 2. Non-product text → `>>> NEED YOU`, do not save. First line: received at `TZ=America/Toronto date '+%H:%M'` and elapsed `****h:mm****` (from `run_start` in STATUS and `date`). If empty, print `>>> NEED YOU: paste the twist text or path after /twist` and stop.
2. **Print** `>>> TWIST RECEIVED: at <step>, parked <job or none>` and the status line (`DISPLAY.md`).
3. **Park** the running job: finish it if under 10' of its timebox remain; otherwise leave its job branch and worktree unmerged and record branch + worktree in STATUS. Commit STATUS on the base branch (STATUS `Base branch`).
4. Run `twist-handler` → `work/twist-delta-<n>.md` (8').
5. Run `architect` on the delta, one pass (10'; Muse if ON, else Sonnet — G2 architect runs Sonnet via model override) → `work/reviews/arch-review-G2.md`.
6. Run `judge` for **G2** (8') → `work/gates/gate-G2.md`. Escalations: at most 3, `>>> NEED YOU` with defaults; wait for the human's reply (no timer auto-proceed).
7. Run `planner` once: answer the architect, turn the approved delta into job files (`J<m>-twist<n>-<slug>`, tiers, affected tests).
8. Delta jobs through the normal build loop (`SKILL.md` §3, §3a), breakers on the affected parts only. Freeze rule: twist T1 jobs may start until 17:30; after that, fix-sized jobs only.
9. Records (`TWIST.md` §9, `docs/TWIST-LOG.md`); **after the delta jobs merge**, write STATUS with the 5-line handoff and tell the human to open a new session and run `/resume-flow`.

Arrival before G1, during step 7, after 17:30 or during docs / G3: use the table in `TWIST.md` §5.
