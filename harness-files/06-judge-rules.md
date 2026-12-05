# 06 — Judge rules

**In short:** the judge approves on the human's behalf, using these rules. It only reads files and never runs commands. Every gate has a "Missed" section, and every Missed line needs an owner.

The quality of a gate comes from **these rules**, not from how clever the agent is.

## 1. Inputs

- The planner's options **without the reasoning column** of the decision table. The judge still reads the draft CONTRACT, data model and job list (`02-agents.md §5`).
- The raw spec and this file.
- At G3: also `checks.md` and the breaker reports.
- **The judge has no shell.** It reads files only. Every command result it relies on (`git diff`, `git status`, clean clone, package list) must be a row in `checks.md` or a file in `work/raw/`. No file → NOT RUN; never trust the orchestrator's word.
- **Output is short:** the gate file stays at about 150 lines or less.

## 2. Priority order

1. [SPEC]
2. Does not fail a hidden test
3. Security
4. Invariants under load
5. Documentation
6. [EXTRA]

## 3. Defaults when the spec is silent

**Always (every spec):**

| Situation | Default |
|---|---|
| Invalid body or missing field | 400 |
| Resource does not exist | 404 |
| Malformed id vs missing id | The CONTRACT must state **both** statuses separately (malformed-id status and missing-id status); missing → G1 blocks the gate (reject). If the spec is silent: malformed id = 400 (a validation error), missing id = 404. |
| Unique conflict | 409 |
| Business rule broken | 422 (or 409 for contention / state conflicts, cards C2, C3) |
| Wrong Content-Type | 415 |
| Body too large | 413 |
| Check order | **The CONTRACT must state the final order.** Default: `401 (if C1 ≠ none) → 400 → 404 → 409 / 410 / 422` (Q83) |
| Success response | Exactly the spec's shape, **including non-JSON ones** (e.g. `302` + `Location`, empty body). The error shape applies to errors only |
| Response fields | Exactly the fields the spec lists; add none |
| Unknown body fields | Ignore; never store |
| Error body | The spec's shape; silent → `{ "error": { "code", "message" } }` |
| Normal conflict under concurrency | never 5xx: lock / deadlock / timeout errors from a normal conflict map to 409 or are retried (card C3) |

**Card-owned** (only when that card is on, `cards/INDEX.md`):

| Situation | Default | Card |
|---|---|---|
| Missing / invalid token | 401 | C1 (mode ≠ none) |
| Resource not owned by the caller | 404, never 403 — **unless the spec or twist says otherwise**; an explicit spec code wins and the conflict is recorded in DECISIONS | C1 |
| Oversize body without a token | The CONTRACT must say whether 413 or 401 wins (depends on hook order). Missing → reject | C1 |
| Sold out / not enough / contention | 409 or 422, written in the CONTRACT | C2 |
| Illegal state transition, time overlap | 409 | C3 |
| Expired | 410 if the spec uses it, else 404 | C3 |
| Lists | Spec shape; silent → bare JSON array, with a size cap | C4 |

The day's spec-specific defaults live in `work/domain/contract-decisions.md` (written by the planner from the cards, `cards/INDEX.md §3`).

## 4. Forbidden

- [EXTRA] that changes spec behaviour.
- Rate limiting (it can fail the load test, W19).
- A BEYOND-SPEC row without a test.
- A package outside the approved list (`08-stack-scaffold.md §1`).

## 5. Ties (Q111)

Two equal options → pick the one **closest to the spec's wording**. Still equal → pick the one with **less code**.

## 6. Escalate to the human only when

- Two readings of the spec give different contracts and no default in §3 fits.
- A twist contradicts the old spec in a way that can fail hidden tests.
- A package outside the list is needed.
- A decision card concerns security or an invariant (`07-stop-rules.md §8`).
- Escalation ids carry the gate: `G1-E1`, `G3-E1`.
- **At most 3 lines per gate.** From the 4th on, the judge decides by §2 (Q17).

## 7. Limits

- The judge may reject a whole plan at most twice. The third time, escalate (Q112).
- The judge writes only `work/gates/gate-G<n>.md`.
- The human may overturn a judge decision after the gate, recorded in DECISIONS (Q18).
- Dry-run calibration: the human reviews in parallel; every mismatch becomes a new rule.

## 7b. Capacity (G1 and G3)

- G1: every input in `docs/CAPACITY.md` §1 has a value, a reason and a source (default / human). Every config value in §3 points to a §2 line. Every §2e trade-off cites a number, the cost accepted and the switch trigger. A number or trade-off without a derivation is rejected.
- G3: §4 has a measured value for every row, tier `ran`. A row that did not run is `NOT RUN`, never copied from §1.
- G3: an **INCONCLUSIVE** or partly measured row is **not a PASS** unless the reason is written and the judge accepts it explicitly in `gate-G3.md`; if it cannot be measured, drop the row.

## 7c. Lessons kept from earlier runs

- **Skipped at G3:** every test row in `checks.md` has a skipped count; skipped > 0 without a reason → reject (`05-verify.md §1`).
- **No fixed default in Option 1:** the planner mixes the order and marks no option as default.
- **G3 checks against the real source:** pass / fail / skipped counts in `gate-G3.md` are copied from the Vitest output, never summarised; STATUS matches `git log`.
- **How to review:** check every number against its source file, write `file:line` and the tier; every gate ends with a "Missed" section.
- **Does the judge really challenge?** Counting Option 2 picks means nothing (no default order). Measure the number of times it **rejects a tier or a planner proposal** with a reason, and the number of times it chooses differently from SCAFFOLD / CAPACITY with a reason.

## 8. G1: cards, domain pack, tiers, conditions

- The judge approves the tier of each R clause (`04-job-flow.md §2`) in the same pass as the decision table.
- **Cards** (`cards/INDEX.md`): C1 has a mode and a reason; every spec signal has a card or a fallback line; max 4 cards. Missing → reject.
- **Domain pack** `work/domain/` (3 files) and the **mapping table**: every R and A points to at least one invariant or T1 item. Missing → reject.
- **Reject** a clause of the T1 floor (the always part + the T1 items of the selected cards) that is not T1 or points to no test; list it under Missed.
- Job 1 (scaffold) is always T1.
- The judge may not approve more than 2 parallel makers.
- **At most 5 blocking conditions** per gate: a blocking condition needs a plan rewrite before work starts. Every other finding goes to **Missed with an owner** (§10), so it turns into a test or an accepted risk without another planner loop.
- After the gate, **one** planner run handles every blocking condition, every owner and every CAPACITY fix, sending diffs only.

## 9. (reserved)

## 10. Pre-G3 checklist (the orchestrator runs it, the judge reads the rows)

The orchestrator runs every item, records one `checks.md` row per item, **then** calls the judge. The judge's `work/gates/gate-G3.md` carries exactly one machine line `Verdict: SUBMIT` or `Verdict: NO-SUBMIT` near the top; the `ending.html` banner reads only that line (`11-docs-evidence.md §6`).

| # | Check | Pass when |
|---|---|---|
| 1 | STATUS matches `git log` | last commit, job, gate in STATUS = git |
| 2 | Evidence committed | `git status --porcelain work/ docs/` is empty |
| 3 | `checks.md` valid | every row has 7 columns in order (`05-verify.md §7`) |
| 4 | Doc review exists | `work/reviews/doc-review-<n>.md` exists, no FAIL |
| 5 | BEYOND-SPEC complete | every fix job that added or changed [IMPLIED] / framework behaviour has a row with a test (not needed for pure contract fixes) |
| 6 | Clean machine as judged | `git clone` → `docker compose up` on 8080, no `.env` → `/health` + maker tests pass (`05-verify.md §6`) |
| 7 | Load after the last change | if any path outside the G3-reuse allowlist (`05-verify.md §6`) changed after step 7: short load + invariant queries re-run |
| 8 | Packages | `package.json` of `api/` and `breaker-tests/` only use approved packages (`08-stack-scaffold.md §1`) |
| 9 | 503 paths | pool / lock / statement timeout tests ran on the last commit |
| 10 | Raw output | `work/raw/` holds the Vitest output of the G3 runs |
| 11 | METRICS and cost | cost of the run filled (`11-docs-evidence.md §1`) |
| 12 | Layout check | `python3 tools/check-layout.py --phase g3 --clean-clone` passes |

## 11. Missed lines need an owner

- Every line of a gate's Missed section, and every non-blocking finding, becomes **one of two things**: (a) a test in a named job or breaker run; (b) an accepted-risk row in `docs/DECISIONS.md`. The planner records which in its single post-gate run. (T1)
- At the next gate the judge re-reads the previous Missed list and checks each line has an owner. (T2)
