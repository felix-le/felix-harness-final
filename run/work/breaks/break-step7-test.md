# Step 7 test break (test-breaker), main code da3ba98

Raw: work/raw/step7-full-2.txt (+ -2a..2e parts, step7-proof-*.txt). Stacks: main :8080, ORDER_HOLD_SECONDS=2 :8086, =3 :8087, j12sec :8088 with a scratch receiver, j12b :8089.

## Result
Main 763 pass / 0 fail / 13 skipped (NOT RUN: J12 live receiver 10 in the plain run, webhooks 2, DNS it.skip 1). Expiry 6/6, waitlist 28/28, security webhook-delivery 6/6, J12 live receiver 10/10 on dedicated stacks. App defects: none found.

## The 18 run-1 failures: all test/env (tier ran)
- expiry.test.ts (5) and waitlist X67 (12): the stack had ORDER_HOLD_SECONDS=600. Pass on small-hold stacks.
- framework body-limit 413: test default 10240 but CAPACITY section 3 is 131072. Fixed in framework.test.ts (uncommitted edit kept).
- security/event-scope.test.ts, webhook-delivery.test.ts: wrong container names / no receiver. Env.
- security/checkin.test.ts `_` wildcard variant edit kept (a code ending in `_` made the variant equal the code).

## Test fixes made in this run (breaker-tests only)
- ledger.test.ts I2 whole-DB check failed once: checkin.test.ts voided a ticket and decremented sold_qty in two statements, a transient the whole-DB query saw (rows quiescent-clean afterwards). checkin.test.ts now does it in one CTE; ledger I2 retries up to 8x. Not an app defect (ticket creation is in the pay tx; pending holds do not touch sold_qty).
- waitlist (a) +700ms: promoted order's own 2 s hold lapsed before the assertion (30 buys + 1.5 s sleep). Accept expired only when now >= expires_at. Passes 2/2 reruns.
- events.test "lists published only" flaky: 5/5 isolated passes, passed in the full run; no repro. Likely cross-file shared state.
- security/event-cancel.test.ts payload test needs DB_CONTAINER (default j13-db-1): env.
- security/step7-webhooks-real.test.ts (other author) needs receiver :9177 and s7sec stack: excluded here, NOT RUN by this run.

## Guard proofs (worktree, port 8082, removed afterwards)
- Order visibility, api/src/orders/read.ts:62 (return for any user): DETECTED, 2 failures in security/orders.test.ts.
- Refund locks, api/src/refunds.ts:55,56,59 (FOR UPDATE removed) and :68 (`AND status = 'valid'` removed): NOT DETECTED, 62 pass each time. Cause: PK on refund_tickets(ticket_id) turns a double refund into 23505 -> 409, so no test can observe the missing locks except by deadlock. Severity: low (defence in depth; tests do not prove the lock order). Question for the maker: is lock order meant to be test-visible?
- J1-J3 and X78 guard proofs: NOT RUN (X78 is not in work/domain/attack-cases.md; J1-J3 not repeated).
- Role matrix, FK 23503 -> 404 on team delete paths (step7-sweep "FK / constraint paths"), concurrent team delete: pass in the main run. Ledger p95 and waitlist load: NOT RUN.

git diff --exit-code api/ : exit 0.
