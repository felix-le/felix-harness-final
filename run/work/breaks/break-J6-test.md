# Break J6 (test-breaker): pay, cancel, order reads, expiry, ledger

Target: wt-J6 stack http://localhost:8081 (tier: ran). Files: breaker-tests/pay.test.ts (18 tests), breaker-tests/expiry.test.ts (+1 J6 test, run on a second stack ORDER_HOLD_SECONDS=3, port 8095, torn down).

Result: pay.test.ts 18 passed / 0 failed / 0 skipped (work/raw/J6-test-pay.txt). expiry.test.ts 6 passed on the hold=3 stack.
Failures against the app: none.

Covered: pay order 401/404/403/400/409/402 incl. 404 before 400, 403 before 400 for owner and staff, invalid_card variants (11 bodies), declined stays pending and a retry with the good card works, bad card on a cancelled order 400, declined on a cancelled order 409; cross-tenant 404; parallel double-pay x5 (12 requests: exactly one 200, one ledger row, tickets once); pay vs cancel race x8; 20 parallel pays on 5 orders for 5 units; cancel releases inventory at once; double cancel race; pay and cancel after expires_at 409 before the sweeper, reads show expired, inventory freed; /me/orders, /me/tickets, org orders pagination, cursors, scoping; invariants I1 I2 I3 I4 I5 over SQL.

GUARD PROOF: temporary break in a detached worktree of J6 HEAD: api/src/orders/pay.ts:43 removed `AND status = 'pending'` from the pay UPDATE. Stack proof on :8082. 7 tests failed for that reason (pay-after-cancel returned 200, cancel-after-pay returned 200, pay vs cancel race gave two winners, double pay returned 409 `conflict` instead of invalid_order_state). Worktree and stack removed. `git diff --exit-code run/api/` = 0.

Observations (not failures):
- The parallel double-pay test did NOT fail under the break: the ticket-type FOR UPDATE lock plus the unique ledger index still blocked a second charge. The status guard is defended in depth.
- tests/events.test.ts inserts raw pending orders with hand-set sold_qty (fixture rows, e.g. tt_I8jM... sold_qty 3, 0 tickets). A whole-DB I2 query is therefore red on a shared DB. My invariant check is scoped to the ticket types the file created.
- breaker-tests/security/pay.test.ts (security breaker, not mine) fails on `GET /api/orgs/{id}/ledger` without token: 404 not 401 (ledger route is not in J6 scope; likely a later job).
- Contract is silent on sweeper observability (no route shows stored status); the sweeper effect is checked only via reads and freed inventory.
