# break-J5-test
Verdict: PASS for J5 (no defect in R64-R77, R91, R92). Tests: breaker-tests/orders.test.ts (27), expiry.test.ts (5), PROFILE.contended set to parallel orders on one ticket type.
Run (:8081, default hold 600): 272 tests, 267 pass, 5 fail, 0 skipped. Raw: work/raw/J5-breaker.txt.
Expiry run (second stack ORDER_HOLD_SECONDS=3, port 8084, EXPIRY_HOLD=3): expiry.test.ts 5/5 pass, orders.test.ts 27/27 pass (2 cancelled-event tests need DC_PROJECT of the target stack; they set status via SQL because the event cancel route does not exist yet).

## The 5 failures (none is a J5 defect)
1. expiry.test.ts x4 on :8081: stack has hold 600, test needs EXPIRY_HOLD. NOT RUN on that stack; pass on the 3 s stack.
2. framework.test.ts "oversize body with Content-Length (>10240 B) -> 413": got 400. App BODY_LIMIT is 131072 (orchestrator-given), so the kit's 10240 B probe is below the limit. Question, not a J5 failure: kit probe size vs BODY_LIMIT. Repro: `curl -i -XPOST localhost:8081/api/auth/register -H 'content-type: application/json' --data-binary @<11 KB file>`.

## Covered and passing
201 shape, pending, hold expires_at; free order paid + tickets + holder_email default + 3 distinct random codes; 401, unknown/draft/cancelled(SQL) event 404 before 400; key 1/255/0x20-0x7E ok, empty/256/non-ASCII/missing 400; bad items (0, -1, 1.5, string, null, 1e400, 2^53, 101 lines, tt of other event, ghost tt, NUL) 400; MAX_SAFE_INTEGER and 2x MAX_SAFE_INTEGER -> 400 max_per_order_exceeded; 1e11 total ok; max_per_order summed over split lines; 400 beats sold_out; sold_out all-or-nothing over 2 types; sales_closed (before start, after end, one closed line); public remaining reflects hold.
Idempotency: replay same status+body, reorder/split same identity, no new hold on replay; same key different body / other event 409; per-user key; failed request does not consume key (400 and 409); replay of 201 after sold out; 404 event beats replay; 30 parallel same key = 1 order; 20 parallel same key different bodies = 1x201 rest 409; 8 users same key = 8 orders.
Race: 200 parallel x1 on 50 units = exactly 50x201 / 150x409 sold_out, 0x5xx; 150 parallel mixed qty 1..5 on 2 types (opposite line order) never oversell; 60 parallel opposite-order 5 types = 30 sold, 0x5xx (no deadlock); 40 parallel distinct keys one user on 10 units = 10.
Expiry (3 s hold): hold blocks, expired hold frees units for next buyer, remaining restored, 20-parallel waves before/after expiry exactly 5 sold each, replay of an expired order returns original 201.
Invariant queries after run (db j5): sold_qty > quantity: 0; held+paid order_items sum > quantity: 0; order total <> sum(items): 0; duplicate idempotency keys: 0.

## Guard proof
Proof worktree from job HEAD 27aa342, break: removed `FOR UPDATE` from the ticket-type lock query at api/src/orders/create.ts:53 (`SELECT id FROM ticket_types ... ORDER BY id FOR UPDATE`). Proof stack :8085 (8082 was occupied). Suite failed on exactly the oversell tests: 200 parallel got 60 x 201 (expected 50); mixed-qty 48 > 40; deadlock/opposite-order test 43 sold (expected 30); one-user 20 vs 10; plus security test oversell 20 vs 3. Everything else passed. Worktree and stack removed. `git diff --exit-code run/api/` = 0.

## Notes / questions
- R64-R77, R91, R92 contain no GET/list route; order GET/list (CONTRACT :101-104) belong to another job's R ids. No R in J5's range lacks a route. Pay and cancel not tested (other jobs); cancel-event route absent so the cancelled branch was driven by SQL.
- Not tested: sold_qty increments (happens on pay, outside J5).
