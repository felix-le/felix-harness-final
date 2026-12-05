# DISPLAY — what the human sees in the terminal

Goal: in 3 seconds the human knows which step is running, what is done, what comes next, and whether they must do something. Everything prints **in the terminal**, short, with separators. The human should never need to open STATUS or the log to know where things are. (Source: harness-files 16-progress-display.md; run-3: the human could not tell where the flow was, and a stop message went to a subagent view.)

## 1. Always (T1)

Exactly **three block types** (star DONE/NEXT, `>>> NEED YOU`, `>>> TWIST RECEIVED`) plus the status line. The warnings, the handoff and ALL DONE below are plain lines, but **always printed**. Everything printed is in English.

| # | What | When | Format |
|---|---|---|---|
| 1 | **Status line** | End of **every** orchestrator turn | compact step bar (§1b) + `[J3/8 · T1 · 12'/25' · elapsed ****1:05**** · 5h 31% · Muse ON · br job/J3-accounts · 2h10 to freeze 16:30]` — `br <branch>` is required: the running job's branch, or the base branch |
| 2 | **Star DONE + NEXT** | After every step, job and gate | see §1a |
| 3 | **NEED YOU** | Every time the human must act (escalation, usage numbers, settings edit, a manual step) | `>>> NEED YOU: <what to do> (default: <default>; waits for your reply)` on its own lines |
| 4 | **TWIST RECEIVED** | When the human sends `/twist` | `>>> TWIST RECEIVED: at <step>, parked <job>` (`TWIST.md`) |
| 5 | Timebox warning | A job reaches 80% of its timebox | `⚠ J3 near timebox (20'/25') → plan: split the job` |
| 6 | Stall warning | No new log line for 10' | `⚠ no progress for 10' (waiting on: test-breaker J4)` |
| 7 | 5-line handoff | After a compaction (hook) and at `/resume-flow` | where we are · what just finished · what is next · what we wait on · last commit |
| 8 | ALL DONE | After G3 SUBMIT. After ALL DONE, run `python3 tools/make-ending.py` to write `ending.html` | §1a block + table: jobs, defects found by breakers, tests pass/fail/skipped, real vs planned time, **cost of the run** (usage start → end, tokens by agent). **Also in the repo, not terminal only:** scribe writes the final README Live status (`ALL DONE · G3 <verdict> · tag <tag> · last commit <sha>`, `SKILL.md` §10 step 0); `ending.html` opens with the ALL DONE banner |

Escalations always show their default and wait for the human's reply (no timer auto-proceed: the orchestrator cannot wake itself).

### 1a. Star DONE block

The elapsed time is `h:mm` since `/start` (`0:00`), from `date` and `run_start` in STATUS, never counted by hand:

```
******************** DONE: J3 accounts (9') merged job/J3-accounts → <base> ******* ****1:05**** ********************
NEXT: J4 money (T1, 25') · br job/J4-money
```

When the whole run ends, print three star lines around `ALL DONE`:

```
********************************************
******************** ALL DONE ****1:12**** ********
********************************************
```

### 1b. Step bar

A segmented bar that shows **all** steps and fills white up to where the run has reached. It is part of the status line and the flow map — **not** a new block type.

- **11 segments**, one per flow step (`SKILL.md` steps): 0 Preflight, 1 Read, 1b Cap, 2 Analyse, 3 G1, 4 Scaffold, 5 Build, 6 Twist, 7 Break, 8 Docs, 9 G3.
- Finished step = `████` (white/full), current step = `▓▓▓▓`, pending step = `░░░░`. Segments are separated by `│` and the whole bar is wrapped in `[ ]`.
- **Compact bar** (no labels) is printed with the status line at the end of every orchestrator turn, before the `[...]` status fields.
- **Full bar** (short label under each segment: PF, Read, Cap, Analyse, G1, Scaff, Build, Twist, Break, Docs, G3) is printed at every step change (flow map, §2) and by `/flow-status` (§3).
- The bar counts **steps only**. Step 5 Build job progress stays as text in the status line (`J3/8`); jobs never fill the bar.

Worked example — running Step 3 (Design + G1), steps 0–2 finished:

```
[████│████│████│████│▓▓▓▓│░░░░│░░░░│░░░░│░░░░│░░░░│░░░░]
 PF   Read  Cap  Analyse G1  Scaff Build Twist Break Docs  G3
```

Compact form of the same moment, as printed with the status line:

```
[████│████│████│████│▓▓▓▓│░░░░│░░░░│░░░░│░░░░│░░░░│░░░░] [Step 3 · G1 architect · elapsed ****0:10**** · 5h 23% · Muse ON · br main]
```

## 2. Flow map

`/start` prints the 9-step map once with the planned times (G1 10:45, freeze 16:30, docs 18:15, end 19:00). At every step change, print it again with ✓ on finished steps and ▶ on the current one, together with the **full labelled step bar** (§1b).

## 3. `/flow-status` (T2)

The human may type it at any time. Read-only: prints the flow map with the full labelled step bar (§1b), the current step and job, what is next, and what waits on the human.

## 4. Usage warnings (T2)

5-hour usage reaches **60%** → print a warning; **70%** → architect drops to Sonnet, breakers sequential (planner and judge already run Sonnet; `SKILL.md` §5).

## 5. When nobody watches (T3, needs a check before relying on it)

Sound on the Mac (`say` / `osascript`) and a push to the Claude phone app at NEED YOU, at each gate and at ALL DONE; colours by line type. Not verified yet: do not depend on them.

## 6. Note for the human

Claude Code shows several views: the main session and each subagent. **Type only in `main`** (the input line shows no `@…`). To switch: press ↓, select `main`, Enter.
