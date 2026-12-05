# break-J16-test (test-breaker, job J16 teams core, stack :8081)

Tests: `breaker-tests/teams.test.ts` (19 tests, built from Addendum A), `breaker-tests/events.test.ts` updated (event shape now has `team_id`, null). Raw: `work/raw/J16-breaker-full.txt`.

## Result
- teams.test.ts: 19/19 pass. Role cells that disagree with the addendum: none.
- Covered: every team route x {owner, S0, member, lead of team, lead of ancestor, lead of sibling, lead of descendant, non-member, anon}; root create owner-only; child create by lead of team/ancestor; add/remove by owner/lead; D53 union rule (incl. C1 case); order manage 403 -> user 404 -> subtree 403; already_member 409 both roles; remove non-member 404; org-member removal drops rows; team delete drops rows (observed via first-team rule); depth 5/6, move-subtree depth, cycle (self, child, grandchild, cycle wins over depth), team_not_empty (children); other-org team/parent 404; pagination; parallel add (one 201 of 12), parallel cycle moves x6 rounds (no cycle in GET walk), parallel depth.
- Full suite (stack lacks EXPIRY_HOLD small hold): 578 pass, 20 fail, 19 skipped. Failures: expiry.test.ts (5) and waitlist.test.ts X67 (11) need ORDER_HOLD_SECONDS small stack: environment, NOT RUN-equivalent; security/event-cancel (1) SQL probe needs docker env var; security/webhook-delivery file skipped (6).

## Guard proof
Break: `api/src/teams/access.ts:38` (leadsOnPath) dropped `AND m.role = 'lead'` in a throwaway worktree on :8082. teams.test.ts failed ("add: non-managers 403": member M got 404 instead of 403 for unknown user, i.e. passed manage check). Only that one test failed. Reverted by removing the worktree; `git diff --exit-code run/api/` = 0. Note: POST child/PATCH/DELETE by a plain member stayed 403 under this break because `leadsAnyTeam` (routes/teams.ts:47) catches them first (defence in depth, not a fault).

## Findings
- F1 (medium, not teams-related, needs check on main): whole-DB invariant I2 fails on this stack (ledger.test.ts I2): two ticket types with `sold_qty`=2 but live tickets 1 (paid order, partial refund) and 0 (event cancelled, order paid). Created in the first full run. Cause unknown (refund sold_qty decrement or event-cancel recompute raced?). Repro: run full suite, then `SELECT tt.id FROM ticket_types tt WHERE tt.sold_qty <> (SELECT count(*) FROM tickets t WHERE t.ticket_type_id=tt.id AND t.status<>'void')`. J16 did not touch these paths; confirm on main.
- F2 (info): events.test.ts exact-field assertion updated for `team_id` (contract: returned on every event).
- Question Q1: event team coverage/lead rows (R2, R5, R6, R7 event side) not testable here: `team_id` is not settable until J17a. NOT RUN.
- Question Q2: limit>100 clamps to 100 on team lists (matches contract); no failure.
