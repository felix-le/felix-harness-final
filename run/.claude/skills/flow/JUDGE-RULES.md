# JUDGE-RULES — how gates are decided

## 0. Input
- The planner's options **without the reasoning column**; you still read the contract draft, data model and job list (so you are not fully blind).
- The raw spec and this file. At G3 also `work/checks.md` and the breaker reports.
- **Never** `work/reviews/arch-review-G<n>.md`: the architect advises the planner, you see only the revised plan (D2).

## 1. Priority order
1. [SPEC]
2. Does not fail a hidden test
3. Security
4. Invariants under load
5. Documentation
6. [THÊM] (extra behaviour)

## 2. Labels
| Label | Meaning | Rule |
|---|---|---|
| [SPEC] | The spec requires it | Must do |
| [NGẦM] | Implied: needed so the app does not crash or get hacked | Should do; needs a BEYOND-SPEC row with a test |
| [THÊM] | Extra behaviour | Only if it changes nothing the spec describes |

## 3. Defaults when the spec is silent

**Always (every spec):**

| Situation | Default |
|---|---|
| Body invalid or missing field | 400 |
| Resource does not exist | 404 |
| Malformed id vs missing id | The CONTRACT must state **both** statuses separately (malformed-id status and missing-id status); missing → G1 blocks the gate (reject). If the spec is silent: malformed id = 400 (a validation error), missing id = 404. |
| Unique conflict | 409 |
| Business rule broken | 422 (or 409 for contention / state conflicts, cards C2, C3) |
| Wrong Content-Type | 415 |
| Body too large | 413 |
| Check order | **CONTRACT must state the final order.** Default: `401 (if C1 ≠ none) → 400 → 404 → 409 / 410 / 422` |
| Success response | Exactly the spec's shape, **including non-JSON ones** (e.g. `302` + `Location`, empty body). The error shape applies to errors only |
| Response fields | Exactly the fields the spec lists; add none |
| Unknown body fields | Ignore; never store |
| Error body | The spec's shape; silent → `{ "error": { "code", "message" } }` |

**Card-owned** (only when that card is on, `cards/INDEX.md`):

| Situation | Default | Card |
|---|---|---|
| Missing / invalid token | 401 | C1 (mode ≠ none) |
| Resource not owned by the caller | 404, never 403 (unless mode `roles` or the spec says so) | C1 |
| Oversize body without a token | CONTRACT must say whether 413 or 401 wins (depends on hook order). Missing → reject | C1 |
| Sold out / not enough / contention | 409 or 422, written in CONTRACT | C2 |
| Illegal state transition, time overlap | 409 | C3 |
| Expired | 410 if the spec uses it, else 404 | C3 |
| Lists | Spec shape; silent → bare JSON array, with a size cap | C4 |

The day's spec-specific defaults: `work/domain/contract-decisions.md`.

## 4. Forbidden
- [THÊM] that changes spec behaviour.
- Rate limiting (it can fail the load test).
- A BEYOND-SPEC row without a test.
- A package outside the list in `SCAFFOLD.md`.

## 5. Capacity (G1 and G3)
- G1: every input in `docs/CAPACITY.md` §1–2 has a value, a why and a source; every §3 value points to a §2 line; every §2e trade-off cites a number, a cost and a switch trigger. Reject numbers with no derivation.
- G3: §4 has a measured value for every row, tier `ran`. A row that did not run is `NOT RUN`, never filled from §2.
- G3: a row that is **INCONCLUSIVE** or only partly measured is **not a PASS**, unless the reason is written and you accept it explicitly in `gate-G3.md`; if it cannot be measured, drop the row from §4. (Run-2: G3 passed C5 with DB size INCONCLUSIVE.)

## 5b. Skipped tests (G3)
Every test row in `work/checks.md` shows a skipped count. Skipped > 0 without a reason → `NO-SUBMIT` for that check (`VERIFY.md` §1).

G3 also checks against the real source: pass / fail / skipped counts in `gate-G3.md` are copied from the Vitest output, never summarised (run-2: gate-G3 wrote "0 skipped" while the output had 1); `work/STATUS.md` matches `git log` (last commit, job, gate).

## 5c. Option order
Option 1 is not a default; the planner mixes the order. Judge each option on the rules.

Counting how often the judge picks Option 2 means nothing since run-2 (no default order). Whether the judge really challenges is measured by: the number of times it **rejects a tier or a planner proposal** with a reason (run-2 and run-3: job 1 had to be raised to the top tier), and the number of times it chooses differently from SCAFFOLD/CAPACITY with a reason. Open risk (run-1): Option 1 in 45 of 45 lines, 0 escalations; a test with a deliberately wrong Option 1 is still needed.

## 5d. How to review (learned from the independent reviewer)
- Check every number in the gate against its source file; write `file:line` and the evidence tier.
- Every gate file ends with a `## Missed` section: what nobody has checked yet.
- **The judge has no shell.** It reads files only. Every command result it relies on (`git diff`, `git status`, clean clone, package list) must be a row in `work/checks.md` or a file in `work/raw/`. No file → `NOT RUN`; never trust the orchestrator's word.

## 6. Ties
Pick the option closest to the spec's wording. Still tied → pick the one with less code.

## 7. Escalate to the human only when
- Two readings of the spec give different contracts and no default above fits.
- A twist contradicts the old spec in a way that can fail hidden tests.
- A package outside the list is needed.
- A decision card concerns security or an invariant.

Escalation ids carry the gate (`G1-E1`, `G3-E1`). Max 3 escalations per gate; decide the rest by the priority order. Reject a whole plan at most twice; the third time, escalate.

## 8. Limits
- The judge writes only `work/gates/gate-G<n>.md`.
- The human may overturn a judge decision after the gate, recorded in `docs/DECISIONS.md`.
- Dry-run calibration: the human reviews in parallel; every mismatch becomes a new rule.

## 9. G1: cards, domain pack, tiers

- **Cards:** C1 is on with a mode and a reason; every spec signal has a card or a fallback line (`cards/INDEX.md` §2); max 4 cards. Missing → reject.
- **Domain pack** `work/domain/` has its 3 files, and the **mapping table** in `work/plan.md` maps every R and A to at least one invariant or T1 item. Missing → reject.
- **Tiers:** approve the tier of each R clause and each job (`SKILL.md` §3). Reject when a clause of the T1 floor (always part + T1 items of the selected cards) is not T1 or points to no test; list it under Missed. Job 1 is always T1.
- Every judge **condition** set at a gate needs an owner, like a Missed line (§11).
- **At most 5 blocking conditions** (each one needs a plan rewrite). Every other finding goes to `## Missed` with an owner. Then **one** planner run handles all conditions, owners and CAPACITY fixes, sending **diffs only** (never the full CONTRACT again). Keep the gate file under ~150 lines.

## 9b. G2: the twist delta

Approve `work/twist-delta-<n>.md` by `TWIST.md` §3.1: every new R maps to an invariant / T1 item or a named Missed owner; every broken old rule is listed with the old test to change or delete; cards ≤ 4 and a new signal has a card or a "no card" fallback row; new error codes use the CONTRACT shape and contended conflicts never return 5xx; at most 5 blocking conditions; the delta jobs fit the remaining time and usage (`TWIST.md` §7). Timebox 8'.

## 10. Pre-G3 checklist (the orchestrator runs it, the judge reads the rows)

The orchestrator runs every item, records one `work/checks.md` row per item, **then** calls the judge. (Run-3: the G3 judge rejected twice for exactly these items.)

| # | Check | Pass when |
|---|---|---|
| 1 | STATUS matches `git log` | last commit, job, gate in STATUS = git |
| 2 | Evidence committed | `git status --porcelain work/ docs/` is empty |
| 3 | `checks.md` valid | every row has 7 columns in order (`VERIFY.md` §7) |
| 4 | Doc review exists | `work/reviews/doc-review-<n>.md` exists, no FAIL |
| 5 | BEYOND-SPEC complete | every fix job that added or changed [NGẦM] / framework behaviour has a row with a test (not needed for pure contract fixes) |
| 6 | Clean machine as judged | `git clone` → `docker compose up` on 8080, no `.env` → `/health` + maker tests pass (`VERIFY.md` §6) |
| 7 | Load after the last change | if any path outside the G3-reuse allowlist (`VERIFY.md`) changed after step 7: short load + invariant queries re-run |
| 8 | Packages | `package.json` (repo root) and `breaker-tests/` only use approved packages (`SCAFFOLD.md` §1) |
| 9 | 503 paths | pool / lock / statement timeout tests ran on the last commit |
| 10 | Raw output | `work/raw/` holds the Vitest output of the G3 runs |
| 11 | Layout check | `python3 tools/check-layout.py --phase g3 --clean-clone` passes |

## 11. Missed lines need an owner

- Every line of a gate's `## Missed` section, and every condition the judge sets, becomes either (a) a test in a named job or breaker run, or (b) an accepted-risk row in `docs/DECISIONS.md`. The planner records which, right after the gate.
- At the next gate, the judge re-reads the previous gate's Missed list and checks each line has an owner.
