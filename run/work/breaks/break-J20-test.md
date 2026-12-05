# break-J20-test (test-breaker, twist 1 concurrency, 14:35)

Target: wt-J20 branch job/J20-twist1-concurrency (HEAD 0d9f9f5), stack :8081 (-p j20), BODY_LIMIT=131072. Tier: ran.

## Verdict: PASS for the concurrency and role scope. 0 x 5xx, 0 x 503, roles correct in every race. No app bug found.

## New tests (breaker-tests/teams-race.test.ts, 9 tests, 5 repeated runs + 1 full run, all green)
| Id | Race | Allowed | Seen |
|---|---|---|---|
| R1 | membership add/remove vs GET event / list / ticket-type POST by the same staff (6 rounds x 24) | 200/201/404, end state exact (invisible after add, visible after last-team removal) | ok |
| R2 | event move vs refund by lead + attendees/orders/ticket-types by member + ledger (8 rounds x 30) | refund 201/404 (never 500/403) | 201:36-40, 404:8-13 per run, 0 x 5xx |
| R3 | event move vs 10 buyers order+pay | 201 / 200 (buyers unaffected) | ok |
| R4 | team delete vs event create into it vs event move into it (30 rounds) | 204+404+404 or 409+201+200, no orphan | both outcomes seen |
| R5 | cycle moves a<->b (8 rounds): exactly [200,400]; depth overflow races (5 rounds): depth never > 5 | | ok |
| R6 | lead demotion vs ledger / refund / webhook create (6 rounds) | before: 200/201; after: 403 on all three | ok |
| R7 | org member removal vs team add vs access | no team row left for removed user | ok |
| R8 | 120-request storm in one org (team create/move/member add/remove/event create/move/rename) | no 5xx, no 503 | ok |
| R9 | X74: user in 2 teams, two leads remove one each (x4 requests, 10 rounds) | exactly one 204, user keeps a team | ok |

Refund-vs-move: never 500 (201 or 404 only). Deadlock fix: no 503 in R8 or in the J21 profile contention (24 parallel mixed team writes).

## Security file
breaker-tests/security/team-events.test.ts exists (J17a): sibling-team staff on ticket-types POST/PATCH, attendees, csv, import, cover, check-in, ledger all 404 identical to a missing event: PASS inside the full run. event-scope.test.ts + event-scope-roles: 62 passed (run with J17B_DB=j20-db-1).

## Guard proofs (throwaway worktree, port 8082, `-p proof`, each break removed afterwards; worktree and stack removed)
| Guard | Temporary break | Test | Result (3 runs each) |
|---|---|---|---|
| X74 last-team race | api/src/routes/teams.ts:32 `lockOrgFor` -> `getOrgFor` AND api/src/teams/repo.ts:84 `FOR UPDATE` -> `FOR SHARE` | R9 | RED 3/3: "a lead removed the user's last team" / "exactly one removal succeeds: expected 2 to be 1" |
| X76 cycle | teams.ts:32 `lockOrgFor` -> `getOrgFor` | R5 | RED 3/3: moves answered [200,200] (cycle formed) |
| X77 create vs delete | api/src/routes/events.ts:81 `lockOrgFor` -> `getOrgFor` (create only) | R4 | RED 3/3: delete answered 404 instead of 204/409 |
| X78 move | events.ts:~118 PATCH `load(..., true)` -> `false` | R4 | RED 2/3 (one run raced green): delete 404 with create 201 / move 200 |
Note 1: X74 needs both layers removed. The org lock and the membership row lock (D52) each mask the other, so neither alone is proven by a test (defence in depth, not a defect).
Note 2: in the X77/X78 breaks the delete answered 404 with create 201 and move 200 in the same round. I read this as the 23503 FK error (events_team_fk RESTRICT) being mapped to 404, not dissected further. With the guards in place it is unreachable (R4 30 rounds x 6 runs).
Final: `git diff --exit-code run/api/` = 0.

## Full suite (npm --prefix breaker-tests test, raw: work/raw/J20-breaker-suite.txt)
Tests 18 failed / 701 passed / 60 skipped (779); Files 5 failed / 35 passed / 1 skipped. Env needed: API_URL, DC_PROJECT=j20, DB_CONTAINER=j20-db-1, WT_RUN=<absolute run dir>, J17B_DB=j20-db-1.
Remaining 18 failures are all environment, none is an app failure:
- expiry.test.ts (5) and waitlist X67 expiry group (11): need a stack with ORDER_HOLD_SECONDS small and EXPIRY_HOLD set. NOT RUN on :8081.
- framework.test.ts oversize body (1): the stack runs BODY_LIMIT=131072, the kit expects the 10240 default. NOT RUN against the default.
- security/webhook-delivery.test.ts (file, 1): needs the j12 receiver container (SEC_* env). NOT RUN.
- security/event-scope.test.ts (file, 1): hard-coded container j17b-db-1; with J17B_DB=j20-db-1 it passes (62/62 with event-scope-roles).

## Test hygiene findings (breaker tests, fixed in breaker-tests only)
H1 checkin.test.ts SQL fixtures set tickets to void / event cancelled without keeping I2 and order-status coherent, so the whole-database invariant test in ledger.test.ts failed on a shared DB (sold_qty vs non-void tickets; paid order with void ticket). Fixed with restoreFixture() in checkin.test.ts. I also repaired the 4 polluted rows in the j20 test DB by SQL (test data only; refund-voided tickets untouched, verified 0 rows changed for refund_tickets).
H2 Several older breaker files hard-code a job's container or project (j6, j7, j13, j17b, j12sec); they must be run with the env above.

## J21 profile part
breaker-tests/routes.ts PROFILE.contended now mixes (24 parallel): odd i = team writes on one shared org (same-user add to one team: 201 once then 409 already_member; a<->b team moves: 200/400 team_cycle; event moves between the teams), even i = the existing parallel refunds. Kit contention test passes (0 x 5xx). idRoute / authIdRoute unchanged (teams routes are org-scoped, no public id route; CONTRACT gives no extra methods on /api/orgs/{id}).

## Questions (CONTRACT silent)
Q1 A delete that loses the FK race (see Note 2) is only guarded by the lock; no CONTRACT line states the status. No action.
