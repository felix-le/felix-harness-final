# Break J22 (twist 2 fees/tax/pricing/refunds/ledger) - branch job/J22-twist2-pricing @ f077518, stack j22 :8090

Verdict: no product defect found. Tests: breaker-tests/pricing-j22.test.ts, 34 passed / 0 failed / 0 skipped (work/raw/break-J22-pricing-final.txt).

## Covered (all pass)
tax half-up (5/10%->1, 4->0, 15->2, 14->1, price+fee base, max 1e8+1e8 @2500 bps), per-ticket rounding, order identity total = subtotal - discount + fees + tax, price 0 + fee not free (pending, payable), fee/bps bounds on create and PATCH (-1, max+1, 1.5, "5", null, bool, [], {}), defaults 0, public fee_cents / tax_rate_bps, frozen amounts at pay after PATCH, existing orders unchanged after price/fee/tax PATCH, refund = paid+tax (fee kept), refunded_cents per void ticket, refund.amount = sum, event cancel = paid+fee+tax, refund-then-cancel, ledger fees_cents (fee of normally refunded ticket counted) / tax_cents, gross/refunded/net identities, import cost 0, waitlist promotion carries fee/tax (and price0+fee is pending), parallel refunds/pays/cancel races (no 5xx; SQL identities hold).

## Failures
None in J22 code. Stale older breaker assertions (exact key lists, exact summary toEqual, ledger.test.ts:163 used price_cents) were updated by me (breaker-tests only): attendees, checkin, events, orders, pay, ledger, refunds, lead-money, security/lead-money, security/refunds.

## Full-suite residue (work/raw/break-J22-full2.txt): 802 pass / 18 fail / 24 skipped
- expiry.test.ts (5), waitlist.test.ts X67 block (12): need a small-hold stack; NOT RUN on default hold 600. Re-run with ORDER_HOLD_SECONDS=3 EXPIRY_HOLD=3: 33/34 pass, 1 test timed out at its own 40 s budget (X67 repeat 10 x 3 s hold). With hold 2: 27/28, one test failed only because the promoted order expired inside the test's own wait (700 ms + 1.5 s > 2 s). Both timing artifacts, not defects (raw/break-J22-expiry-waitlist.txt, break-J22-waitlist-hold2.txt).
- security/step7-webhooks-real, security/webhook-delivery: need their own receiver stack, NOT RUN.
- framework.test.ts "oversize body with Content-Length -> 413": got 400 Bad Request. Not touched by J22 (no body-limit change in diff); likely pre-existing on main, not confirmed here (NOT RUN on main).

## Guard proofs (proof worktree, port 8082, removed, `down -v` done)
1. Dropped `refunded_cents = price_paid_cents + tax_cents` from the void UPDATE (api/src/refunds.ts:69): 10 of 33 tests failed (identity queries, refunded_cents null, summary). Caught.
2. Removed FOR UPDATE on the order row (refunds.ts:57) and the tickets rows (refunds.ts:60): 33/33 pass. Then also removed the ticket-type lock (refunds.ts:56): 33/33 pass, also with a new opposite-order multi-type refund test. NOT detectable black-box. Reason (read from code): the later `UPDATE ticket_types SET sold_qty` takes the type row lock and serializes refunds of the same type before the `left` check, and `UPDATE tickets ... AND status='valid'` with the rowCount check guards the same ticket. The explicit locks are redundant in behaviour; removal is an equivalent mutant except for possible multi-type deadlocks, which did not occur in 8 rounds x 18 requests. A lock-presence check would need a code read (doc-reviewer) or a pg_locks probe.

## waitlist.ts edit (outside allowed list) - read
Imports pricing and replaces the inline order insert with insertPricedOrder/priceLines; passes fee and tax_rate_bps; free = priced.total === 0. Needed for fees to apply to promotions; behaviour verified black-box (two tests above). Acceptable, but it is a deviation from the job file's allowed list.

## Open points
- Ticket JSON now exposes refunded_cents (null when not void). Contract silent on null vs absent for non-void tickets: question, not a failure.
- Capacity proof (CAPACITY.md section 4) NOT RUN in this job.
- `git diff --exit-code api/` exit 0.
