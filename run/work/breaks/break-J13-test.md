# break-J13-test (event cancel + cascade) — tier ran
Target http://localhost:8081 (compose j13). File: breaker-tests/event-cancel.test.ts. Raw: work/raw/j13-breaker.txt.
Result: 18 pass / 1 fail / 0 skipped in event-cancel.test.ts.

Verified (pass): authz (401/404/403 staff, 409 second), cascade amounts (partially refunded order refunds only rest, checked-in/comp void, free order no refund/ledger/webhook, pending -> cancelled, waitlist cleared, sold_qty 0, refund_tickets, ledger balances), event_cancelled 409 on patch/publish/tt create+patch/import, public 404 incl cover, order 404, check-in ticket_void, other event untouched, double cancel parallel (1x200, 7x409), races vs refund/check-in, 500-order cancel 2.5 s, 0 x 5xx.

## F1 (Low-Medium) event.cancelled is not last in outbox under concurrent writes
Repro: run test "cancel vs parallel creates, pays, refunds, check-ins..." (3 rounds, fails every run). cancel parallel with check-ins/pays: `select type, created_at from webhook_events where org_id=... order by created_at desc limit 1` returns ticket.checked_in / order.paid with created_at (now() = tx start) later than event.cancelled row (created_at = cancel tx start, taken before its FOR UPDATE wait). Those rows committed BEFORE the cancel took effect, so delivery order by created_at sends event.cancelled before earlier-committed ticket.checked_in/order.paid.
Expected: contract "event.cancelled outbox row last" (deliveries ordered after every committed row).
Actual: sorted by created_at it is not last when the cascade waited on the event lock. Suggest created_at = clock_timestamp() after locks. Cascade's own rows are correctly ordered (order.refunded before event.cancelled).
Note: contract silent on cross-transaction ordering -> question as well.

## Questions (contract silent, no 5xx seen)
- Cancel of a draft event: returns <500 (status not asserted).
- PUT cover on cancelled event: <500, GET cover stays 404.
- PATCH ticket-type quantity on cancelled event: 409.

## Guard proof
Break: api/src/events-cancel.ts:13 dropped `FOR UPDATE` on the event row (temp worktree, port 8082). Result: 6 fails (double cancel parallel: 8x200 instead of 1; 2 event.cancelled rows; refund double-count 3 != 0). Reverted/removed. `git diff --exit-code run/api/` rc=0.

## Not run
Full breaker suite pass/fail not recorded here: earlier full run showed 2 failures outside J13 scope (security injection "list params" response-match; expiry tests need EXPIRY_HOLD stack) - not investigated.

## Re-run 1
Stack :8081 (j13), BODY_LIMIT=131072. F1 test "cancel vs parallel creates, pays, refunds, check-ins..." x5: 5/5 pass (event.cancelled last outbox row). event-cancel.test.ts + security/event-cancel.test.ts: 19 passed, 0 failed, 0 skipped. DB: 36 event.cancelled rows = 36 distinct event ids (exactly one per cancel). webhook_jobs vs subscribed webhooks: 0 mismatches, but no webhooks remain in DB (tests clean up), so job existence checked only via the cascade test (not asserted by DB query now: NOT RUN for live subscribed rows). F1: FIXED (ran).
