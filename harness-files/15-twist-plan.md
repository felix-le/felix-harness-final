# 15 — Twist plan

Replaces the old twist rules in `03-lifecycle.md §4`. Branch rules: `04-job-flow.md §1b`.

## 1. In short
- A twist is expected mid-day at a known time; only its content is a surprise.
- `/twist <text>` parks the running job (job branch stays unmerged in its worktree), `twist-handler` writes the delta, the architect reviews it, the G2 judge approves it, then only affected parts are rebuilt and re-broken.
- The twist wins over the old contract; everything it breaks is written down.
- Usage is the top risk, so the twist has its own budget (§7).
- A new orchestrator session starts after the delta jobs merge, not right after G2.

## 2. Before the twist
- **Twist due time:** `/start` records the expected twist time in STATUS (`12-ops.md §2`). The status line shows `twist due in Xm` before it and `twist due` after it, inside the existing status line — no new block type.
- **Usage reserve:** reach expected twist time with ≥30 pts of 5h limit left (hypothesis). Status shows `5h %`; 60% warn, 70% architect to Sonnet, breakers sequential — planner and judge already run Sonnet (`12-ops.md §4`).
- **Job ordering:** finish T1 contract-surface jobs before expected time. Do not start a job whose timebox ends after the expected twist time, unless T3 or docs. Prefer T3, breaker rounds, docs skeleton.
- **Contract shape:** `docs/CONTRACT.md` single source, one section per endpoint. Error shape from CONTRACT (`08-stack-scaffold.md §1`).
- **Cards:** planner records per off-card the signal that would switch it on (`cards/INDEX.md §1`, generated to `.claude/skills/flow/cards/INDEX.md` in the generated harness). New signal with no card → "no card" fallback row (`cards/INDEX.md §2`) with invariant + attack cases in `work/domain/`, approved at G2. Max 4 cards unchanged.
- **State on disk:** STATUS committed at every job/gate boundary and before parking (`02-agents.md §3b`); parking never loses state.
- **Do not** pre-build guessed twist features (hypothesis: guessed features cost usage and are usually wrong).

## 3. The `/twist` command step by step

| # | Who | Does | Writes | Timebox |
|---|---|---|---|---|
| 1 | orchestrator | Accepts twist **text or a file path**. If the file has the sealed-twist format (cover + twist text + grading hints), save **Part 2 (twist text) only**; Part 3 never reaches any agent. Text that is not a product change → `>>> NEED YOU`, do not save. Stamps elapsed from `date` + `run_start` | `work/twist-<n>.md` | 1' |
| 2 | orchestrator | Prints `>>> TWIST RECEIVED: at <step>, parked <job>` + status line with `br <branch>` | terminal | — |
| 3 | orchestrator | Parks running job: finish if <10' remain, else leave `job/J<n>-<slug>` worktree/branch unmerged, record branch in STATUS | STATUS on `main` | 3' |
| 4 | `twist-handler` | Diffs twist vs `docs/CONTRACT.md`, `work/plan.md`, `work/domain/` (3 files), `work/requirements.md`; writes delta (§4) | `work/twist-delta-<n>.md` | 8' |
| 5 | architect (Muse if ON, else **Sonnet** — G2 runs Sonnet, Opus is G1-only) | One pass on delta only: contradictions, missing card/fallback signals, numbers without source, security/load risks. Advises only | `work/reviews/arch-review-G2.md` | 10' |
| 6 | judge (G2) | Approves/rejects/escalates delta (§3.1) | `work/gates/gate-G2.md` | 8' |
| 7 | planner | Answers architect once (at end of arch-review file, `02-agents.md §5`) + turns approved delta into job files with tiers, Missed owners, affected-tests list (grep) | `work/jobs/<n>.md`, `work/plan.md` diff, delta update | 8' |
| 8 | makers + breakers | Build loop (`04-job-flow.md §1b`, each delta job in own worktree/branch), breakers on affected parts only; step 7 runs everything | code, `work/breaks/break-*.md` | per job |
| 9 | orchestrator + scribe | Records (§9). **New session only after the delta jobs merge**, with the 5-line handoff at that point | `docs/TWIST-LOG.md`, STATUS | 3' |

Rules: STATUS committed before each agent call; paths + 5-line handoff only; parked branch resumes only via named delta job, never silent merge. Main checkout stays on `main`; jobs never commit shared records.

### 3.1 G2 judge criteria
- Every new R maps to invariant/T1 or named Missed owner.
- Every broken old rule listed with old test to change/delete.
- Cards ≤4; new signal has card or fallback line.
- New error codes in CONTRACT shape; contended conflicts never 5xx.
- ≤5 blocking conditions; rest Missed with owner (mirrors G1).
- Delta jobs fit remaining time + usage (§7); cut lowest-ranked new R first, never built-R security/invariant (`03-lifecycle.md §5`).

### 3.2 Human sees / asked
- Sees `>>> TWIST RECEIVED`, `*** DONE` per step (with `merged <br> → main`), status line with elapsed + `br <branch>`. No new block type.
- Asked only escalated G2 lines, ≤3, default after 5' → DECISIONS. Usage asked only per §7.

## 4. The `twist-handler` agent
- Maker-side, no code, no approval, no human contact.
- Inputs (paths only): `work/twist-<n>.md`, `docs/CONTRACT.md`, `work/plan.md`, `work/requirements.md`, `work/domain/`, `cards/INDEX.md` (core; generated `.claude/skills/flow/cards/INDEX.md` in the generated harness).
- Output `work/twist-delta-<n>.md` template:
```text
# Twist delta <n> — <one-line title>
Twist source: work/twist-<n>.md · received at step <s>, elapsed ****h:mm****
## Changes (new R lines)
| Id | Twist says | CONTRACT section | Tier |

## Breaks (old behaviour that no longer holds)
| Id | Old rule / endpoint | New behaviour | Old test to change or delete |

## Domain pack changes
| File | Add / change | Id |

## Cards
| Card | On/off after twist | Signal (twist line) |

## Jobs to redo or add
| Job | Why | Tier | Affected existing tests (grep) |

## Risks if hidden tests think otherwise
| Situation the twist leaves open | Decision | Risk |

```
- Tools: read + write one file, no shell. Model Sonnet (hypothesis). Timebox 8'. Empty/placeholder → rerun once then escalate.

## 5. Table by arrival time
Fixed: 18:15 docs only, 19:00 no pushes (`03-lifecycle.md §3`).

| Arrival | Running work | Re-run | Drop | Gate bend |
|---|---|---|---|---|
| Before G1 | Nothing to park; joins spec | Reader+planner in G1; no G2 | Nothing | G1 approves spec+twist; 10:45 holds |
| During scaffold | Finish scaffold | G1 stands; §3 path; scaffold tests re-run if routes change | Nothing | Normal G2 |
| During build | Park per §3 step 3 | Affected parts only | Lowest unbuilt R first (`03-lifecycle.md §5`) | Normal G2 |
| 16:30–17:30 freeze + step 7 | Stop break at next job boundary | Full break restarts after delta; untouched greens stay valid | All T3 then unbuilt T2; extra rounds (§6 of 03) | Freeze bends for twist T1 jobs only, until 17:30 |
| After 17:30 | No new T1; running fix finishes | Affected tests only | Unbuilt twist R needing new T1 → Missed "accepted risk" in TWIST-LOG | G2 runs but approves ≤fix-sized jobs |
| During docs/G3 | Docs parks; G3 check-only, no restart | Pre-G3 checklist only if code changed pre-18:15 | Twist itself unless 1-line fix pre-18:15 | G3 never approves features; fail → last green (Q7) |

## 6. Twist catalogue
For each type: handling, card touched, and test cases the breakers must add. All cases go into `work/domain/attack-cases.md` with new ids; the domain pack is updated in the same delta.

| Twist type | Handling | Card | Breaker tests to add |
|---|---|---|---|
| New field (optional or required) | Add to CONTRACT + data model; decide the default for old rows and for requests that omit it | card of the owning endpoint | Omit the field (old clients still work, or 400 if now required); field at boundary values; old stored rows read back correctly |
| Changed business rule | Old rule is listed in "Breaks"; every test asserting the old rule is changed or deleted by name | card of the rule (often C3) | New rule at its edge (equal / one past); old-rule regression: the old behaviour must now fail; invariant check query still 0 wrong rows |
| New endpoint | New job with tier; API profile (`breaker-tests/routes.ts`) updated in the same job | card by its signals | Happy path; unknown id → 404 in CONTRACT shape; the kit's id-route cases if it is the new id route |
| Changed status or error codes | CONTRACT diff only; every caller test updated; never 5xx for a normal conflict | C1 / C3 by cause | Each changed code once; the old code must no longer appear; error body shape unchanged |
| New limit or quota | Decide where it is enforced (DB / code) and what the (limit+1)th request gets | C2 (contended) | Exactly at limit succeeds; limit+1 rejected with the decided code; N parallel requests at the limit → exactly the allowed count succeeds, 0 × 5xx |
| New role / auth added to a no-auth API | C1 mode changes (`none` → `token` or `roles`); decide what anonymous callers keep; old data gets an owner rule | C1 | No credentials → 401 where now required, still allowed where not; wrong owner → 404 or 403 per CONTRACT (IDOR); token of a deleted user |
| Changed data shape | Migration or dual-read decided in the delta; old shape tests rewritten, not kept | card of the owning endpoint | Old-shape request rejected or accepted per decision; response shape field by field; stored old rows still readable |
| New concurrency rule | Invariant + enforcement (constraint / lock / retry with jitter) decided before code; guard proof required | C2, often C3 | N parallel identical requests → exactly one winner; partly overlapping parallel writes → 0 × 5xx; guard proof: remove the guard, the test must fail |
| Removed feature | Endpoint or rule deleted from CONTRACT; its tests deleted by name; data kept or dropped by decision | card of the feature | Removed route → 404; no other endpoint changed (regression); docs and README no longer promise it |

## 7. Usage budget
- G2 gate steps 1–7+9: **≤40' and ≤15 pts** (hypothesis: gate is reading-only).
- Delta jobs = normal jobs with own timebox/tier.
- Reserve 30 pts (§2). If spent: cut (1) T3 delta, (2) T2 delta, (3) re-break to changed tests, (4) architect contradictions-only at 70% (planner/judge already Sonnet). Never cut delta file, G2 judge, T1 security/invariant. Architect kept whole when Muse ON; contradictions-only when OFF.
- Two readings only (U0, U3). Otherwise if ≥70% at arrival, one `>>> NEED YOU` for fresh numbers, default = continue with cut order.
- At ≥70% architect to Sonnet, breakers sequential; planner, judge and twist-handler already Sonnet.

## 9. Records

| File | Twist content |
|---|---|
| `docs/TWIST-LOG.md` | One section per twist: received at (clock + elapsed), twist text summary, what changed, what broke, jobs added/redone/dropped, cards after, G2 verdict, usage before/after |
| `work/STATUS.md` | Current step becomes 6 during G2; parked job + `job/J<n>-<slug>` branch + worktree; `br <branch>` in status line; after the delta jobs merge, the 5-line handoff for the new session |
| `work/logs/` | One line per §3 step with elapsed time; CORE GAP lines if the plan does not fit the twist that arrived |
| `docs/METRICS.md` | Twist rows: gate minutes, delta jobs, defects found by re-break, usage points for gate vs jobs |
| `docs/DECISIONS.md` | Every default used after a 5' no-answer, and every "twist wins" conflict with the old contract |
| `work/domain/` | New/changed decisions, invariants, attack cases from the delta, same ids as the delta file |
| README + TRACEABILITY | **Twist docs are a delta-only job**: README twist section + TRACEABILITY rows + TWIST-LOG. No new doc-review round unless the CONTRACT changed shape (`11-docs-evidence.md` §1: max 2 rounds per run) |

Branch/record rule (`04-job-flow.md §1b`): main checkout stays on `main`; shared records (`work/STATUS.md`, `work/checks.md`, `work/logs/`, `docs/METRICS.md`, `docs/TIMELINE.md`, gate files) commit on `main` only. Job branch holds only its "Files allowed" + its job file/break files. Squash commit body lists job-branch subjects. Push `job/*` after maker commit, push `main` after merge; delete remote `job/*` at cleanup. The scribe keeps STATUS, log, METRICS and TIMELINE in line asynchronously (`02-agents.md §3b`); the orchestrator never blocks a job on records.

## 10. Open risks
- New-session-after-delta-jobs timing is untested (hypothesis).
- Mid-turn `/twist` delivery delay unmeasured.
- 10' park rule untested.
- §7 numbers are hypothesis, not a guarantee.
- Sonnet for handler: quality on a bigger twist is hypothesis.
- Phone/sound notifications still "check".
