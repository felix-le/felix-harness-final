# Break J8 (waitlist), test-breaker

Target: j8 stack :8081 (functional); second stack ORDER_HOLD_SECONDS=2 on :8082 (expiry block). Suite: breaker-tests/waitlist.test.ts (28 tests incl. security/waitlist.test.ts run). Tier: ran.

## Failure F1 (medium): public `remaining` > 0 while waitlist non-empty (I12, spec :272)
- Window: from `expires_at` of a held unit until the 500 ms sweeper (or an order create/join) runs expireDue. `remaining` ignores expired pending orders, so it shows the free unit though a waiter is queued.
- Repro: ticket type qty 1; A orders (pending); W joins waitlist; wait for A's expires_at; poll `GET /api/events/{id}` -> `ticket_types[].remaining` every ~5 ms, and `GET .../waitlist/me` (200 = still listed) before and after each read.
- Expected: remaining = 0 on every read while W is listed.
- Actual: 59 of 403 reads (3 rounds, hold 2 s) returned remaining=1 while W was listed (t = +5 ms ... up to ~sweeper tick after expiry). Earlier run: 23.
- Not an oversell: 30 parallel public order creates at expiry+0..700 ms all got 409 sold_out and the waiter got the pending order (8 offsets x 30 buyers, 0 successes, 0 5xx).

## Passed (ran)
- (a) 8 offset rounds x 30 parallel buyers: 0 buyers got the unit; waiter holds pending order; remaining 0 afterwards.
- X67 repeat x10: 409 sold_out, waiter promoted, buyer 0 orders. Promoted order expiry -> next promoted.
- Join check order 401/404/not_sold_out/already_on_waitlist/sales_closed (sales_closed first); FIFO cancel, leave, me 404, shifting positions; 3-unit release with 1 and 2 waiters; refund release; free ticket promotion (paid + valid ticket); X62 import 409, 0 tickets; race 50 joins + release (no 5xx, final positions unique and contiguous, I12 query 0).

## Guard proof
Break: `run/api/src/inventory-stub.ts:6` onInventoryReleased body replaced by no-op (temp worktree, stack :8082 project proof). Result: 16 of 20 selected tests failed (cancel/refund promotion, all (a) offsets, (b), X67, expiry chain, race). Torn down, worktree removed. `git diff --exit-code run/api/` = 0.

## Counts
Real stack: functional 7/7 pass (:8081). Expiry stack: (a) 8/8, X67, expiry chain pass; (b) fails (F1). Test-bug fixes made during run: removed a wrong not_sold_out expectation; position uniqueness checked on final state.
