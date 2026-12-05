# 16 — Progress display and notifications for the human

**In short:** this is the **only** place that says what the human sees in the terminal. Goal: in three seconds the human knows which step is running, what is done, what comes next, how long it has taken, and whether they must do something.

Source: Felix's notes.

**Language:** everything printed is in English, whatever language the human types (01-principles.md §12).

Status column: `rule` = do it now; `check` = not sure it works, test before relying on it.

## 1. Always visible (T1, rule)

Exactly **three block types** plus the status line. Nothing else gets a special format.

| # | What | When | Format |
|---|---|---|---|
| 1 | **Status line** | End of **every** orchestrator reply | compact step bar (§1b) + `[J3/8 · T1 · 12'/25' · elapsed ****1:05**** · 5h 31% · Muse ON · br job/J3-accounts · 2h10 to freeze 16:30]` — `br <branch>` is required (Felix: always show the branch). Merges are shown inside the DONE line: `merged job/J3-accounts → main`; no new block type (04-job-flow.md §1b) |
| 2 | **DONE + NEXT** (star block) | After every step, job and gate | see below |
| 3 | **NEED YOU** block | Whenever the human must act (escalation, usage numbers, settings edit, a manual step) | `>>> NEED YOU: <what to do> (default: <default>; waits for your reply)` |
| 4 | **TWIST RECEIVED** block | When the human sends `/twist` | `>>> TWIST RECEIVED: at <step>, parked <job>` (15-twist-plan.md §2) |
| 5 | Timebox warning | A job reaches 80% of its timebox | `⚠ J3 near timebox (20'/25') → plan: split the job` |
| 6 | Stall warning | No new log line for 10' | `⚠ no progress for 10' (waiting on: contract-breaker J4)` |
| 7 | 5-line handoff | Before an automatic compaction is expected, and on `/resume-flow` | where we are · what just finished · what is next · what we wait for · last commit |
| 8 | ALL DONE | After G3 SUBMIT | the star block below + a table: jobs, defects found, tests pass/fail/skipped, real vs planned time, cost of the run. **Completion is also written to the repo, not terminal only:** the scribe writes the final Live-status line into README (`ALL DONE · G3 <verdict> · tag <tag> · last commit <sha>`, 12-ops.md §6 step 0) and `ending.html` opens with the ALL DONE banner (11-docs-evidence.md §6) |

### 1a. Star DONE block

Finished work is marked with stars so it stands out. The elapsed time is shown in bold stars, as `h:mm`, counted from `/start` (`0:00`):

```
******************** DONE: J3 accounts (9') ******* ****1:05**** ********************
NEXT: J4 money (T1, 25')
```

When a job is merged, the DONE line says so: `DONE: J3 accounts (9') merged job/J3-accounts → main` (04-job-flow.md §1b).

- The elapsed time comes from `date` and `run_start` in STATUS, computed by a one-line `date` command **every turn**. It is never counted or estimated by hand.
- The status line also shows the twist due time when one is recorded: `twist due in Xm` / `twist due` (15-twist-plan.md §2). This is part of the status line, not a new block type.
- When the whole run ends, print three star lines around `ALL DONE` (and the scribe writes the final README Live status + the `ending.html` banner, §1 #8 — the human must see completion without scrollback):

```
********************************************
******************** ALL DONE ***************
********************************************
```

- **Exactly three block types** exist in the terminal: `*** DONE` (star line), `>>> NEED YOU`, `>>> TWIST RECEIVED`. A new kind of message needs a rule here first.

### 1b. Step bar

A segmented bar that shows **all** steps and fills white up to where the run has reached. It is part of the status line and the flow map — **not** a new block type.

- **11 segments**, one per flow step (03-lifecycle.md §1): 0 Preflight, 1 Read, 1b Cap, 2 Analyse, 3 G1, 4 Scaffold, 5 Build, 6 Twist, 7 Break, 8 Docs, 9 G3.
- Finished step = `████` (white/full), current step = `▓▓▓▓`, pending step = `░░░░`. Segments are separated by `│` and the whole bar is wrapped in `[ ]`.
- **Compact bar** (no labels) is printed with the status line at the end of every orchestrator reply, before the `[...]` status fields.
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

- `/start` prints the 9-step map once, with planned times (G1 10:45, freeze 16:30, docs 18:15, end 19:00), and starts the clock at `0:00`.
- Each time a step changes, the map is printed again with ✓ on finished steps and ▶ on the current one, together with the **full labelled step bar** (§1b).

## 3. `/flow-status` (T2, rule)

The human can type it at any time. It prints the flow map with the full labelled step bar (§1b), the current step and job, the elapsed time, what is next, and what waits for the human. **Read-only**: it changes nothing and starts no agent. It is a file in `.claude/commands/` in the generated harness.

## 4. Usage warnings (T2, rule)

The five-hour usage reaches **60%** → warning. **70%** → architect drops to Sonnet, breakers sequential (planner and judge already run Sonnet; see 07-stop-rules.md). The warning shows the load-shedding plan.

## 5. When nobody is watching (T3, check)

| Channel | When | Status |
|---|---|---|
| Mac sound (`say` or `osascript`) via a hook | NEED YOU, DONE of a gate, ALL DONE | check: which hook fires at these moments |
| Phone notification in the Claude app | As above | check: whether Claude Code push notifications or Remote Control work with a CLI session |
| Colours by line type (green DONE, red FAIL, yellow warning, purple NEED YOU) | All lines above | check: whether the terminal shows ANSI colours |

Earlier (Q68) the rule "send a push notification at each gate and at each block" lived in 12-ops.md §5; it moved here and stays **check** until tested.

## 6. Notes for the human

- Claude Code has several windows: the main session (`main`) and one per subagent. **Type commands only in `main`.** To switch: press ↓, select `main`, press Enter. An input line without `@…` is in `main`.
- The old progress-line rule (Q145, `[R4 · job 5/10 · GREEN · 8'/25']`) is merged into section 1 above.
