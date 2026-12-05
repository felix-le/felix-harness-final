# break-J7-test (test-breaker, job 7 refunds + ledger)

Target http://localhost:8081 (compose -p j7), branch job/J7-refunds-ledger. Tier: ran.
Files: breaker-tests/refunds.test.ts (17), breaker-tests/ledger.test.ts (10); PROFILE `contended` changed to parallel refunds on one paid order.

## Verdict: PASS, 0 defects found
- New J7 tests: 27/27 pass (+16 security/refunds.test.ts by the security breaker = 43/43). Raw: work/raw/J7-test.txt
- Full suite (BODY_LIMIT=131072, DC_PROJECT=j7): 426 pass, 5 fail, 19 skipped, 1 file fail. All failures are environment, not J7:
  expiry.test.ts x5 need EXPIRY_HOLD with ORDER_HOLD_SECONDS small (stack has 600) = NOT RUN; security/webhook-delivery.test.ts needs its own receiver (fetch failed) = NOT RUN. Raw: work/raw/J7-breaker.txt
- Note: older tests (pay.test.ts) default sql cwd to wt-J6; set DC_PROJECT=j7 WT_RUN=<wt-J7/run>.

## Covered
Check order (401, 404 stranger/other org/malformed, 403 staff before 400, 400 key/ids/foreign ticket beats 409 state), partial then full refund amounts, status transitions, sold_qty, dedupe, request-order already_refunded vs ticket_checked_in, all-or-nothing, free-order 0 refund entry, price-at-issue, idempotency (replay, conflict across orders, no key kept on failure, 20 parallel same key, parallel conflicting bodies), parallel overlapping refunds (never twice, never over paid), 10x30 bursts, ledger 401/403/404/400, empty ledger, balance at every step, whole-ledger summary on pages, cursor pagination/tamper/cross-org, I2/I3/I4/I5 and refund consistency SQL.

## Guard proof (T1)
Break: removed the `ticket_checked_in` throw, api/src/refunds.ts:58 (temp worktree, port 8082). Failed for that reason only: "per-ticket order: request order decides already_refunded vs ticket_checked_in". Worktree and proof stack removed; `git diff --exit-code run/api/` = 0.

## Weakness found in my own proof (question, not defect)
Removing ALL of order FOR UPDATE, ticket FOR UPDATE and the `AND status='valid'` UPDATE guard, then also the ticket-type lock, was NOT caught by 40 parallel / 10x30 burst tests (26/26 and burst passed). Reasons: refund_tickets PK + the pre-check still stop double refunds at this timing; races are too short to overlap. The lock and the UPDATE guard are therefore NOT proven by a failing test. Defence in depth holds (PK on refund_tickets.ticket_id), so no defect.
