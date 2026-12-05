# Step 7 short, main 9932218 (ran, s7b :8081 hold 600, s7c :8082 hold 2)
Verdict: no product defects found.
- Small-hold stack (expiry, waitlist, promo): 4 files, 82/82 pass. Raw: work/raw/step7-short-smallhold.txt
- Main stack (pricing-j22, seats-j24a, seat-output, transfers, webhook-transfer, ledger, orders, refunds, event-cancel, pay, checkin, cross-feature, all security/): 687 pass, 12 skipped, 2 files failed to load. Raw: work/raw/step7-short-main.txt
- NOT RUN: security/webhook-delivery.test.ts (6) and security/step7-webhooks-real.test.ts (5): need dedicated receiver container and network (SEC_*), not set up. Not in scope.
- No "idempotency" file exists; idempotency is covered inside orders/pay/refunds.
- New: breaker-tests/cross-feature.test.ts (2 tests, pass): promo+seats+fees+tax order, refund of seated ticket (seat freed, fee kept), event cancel, ledger/refund identities, promo redemption count; transfer of seated discounted ticket keeps seat and money, double-book 409, transfer then refund, cancel after.
- Harness fix: sql() defaults in breaker-tests/*.test.ts and security/*.test.ts now DC_PROJECT=s7b, WT_RUN=run dir (env override); DB container defaults s7b-db-1.
- git diff --exit-code api/ = 0. Stacks down -v.
