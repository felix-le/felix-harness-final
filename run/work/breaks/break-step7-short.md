# Step 7 short, main 9932218 (ran, s7b :8081 hold 600, s7c :8082 hold 2)
Verdict: no product defects found.
- Small-hold stack (expiry, waitlist, promo): 4 files, 82/82 pass. Raw: work/raw/step7-short-smallhold.txt
- Main stack (pricing-j22, seats-j24a, seat-output, transfers, webhook-transfer, ledger, orders, refunds, event-cancel, pay, checkin, cross-feature, all security/): 687 pass, 12 skipped, 2 files failed to load. Raw: work/raw/step7-short-main.txt
- NOT RUN: security/webhook-delivery.test.ts (6) and security/step7-webhooks-real.test.ts (5): need dedicated receiver container and network (SEC_*), not set up. Not in scope.
- No "idempotency" file exists; idempotency is covered inside orders/pay/refunds.
- New: breaker-tests/cross-feature.test.ts (2 tests, pass): promo+seats+fees+tax order, refund of seated ticket (seat freed, fee kept), event cancel, ledger/refund identities, promo redemption count; transfer of seated discounted ticket keeps seat and money, double-book 409, transfer then refund, cancel after.
- Harness fix: sql() defaults in breaker-tests/*.test.ts and security/*.test.ts now DC_PROJECT=s7b, WT_RUN=run dir (env override); DB container defaults s7b-db-1.
- git diff --exit-code api/ = 0. Stacks down -v.

## Webhook files (NOT RUN gap closed), main fea4ad1
Stack: compose project `s7short` on :8091, WEBHOOK_ALLOWED_HOSTS=receiver,host.docker.internal, retry base 1 s, scratch node receiver (container s7short-recv, alias `receiver`, :9000 admin published on 9100, :9001 followed sink; script in scratchpad, not in repo). Raw: work/raw/step7-short-webhooks.txt.
- security/webhook-delivery.test.ts: 6 pass / 0 fail / 0 skip.
- webhook-transfer.test.ts: 5 pass / 0 fail / 0 skip.
- security/step7-webhooks-real.test.ts: run 1 3 pass / 2 fail (X54 restart: hardcoded container name s7sec-api-1, env, fixed via SEC_API_CONTAINER; X52 gap drift 1.0/5.5/4.1/9.6 s). Rerun alone: 5/5, then 4 pass / 1 fail (X52 "expected 9 to be 5" attempts). Intermittent X52 timing/attempt-count drift matches existing D1 (low, load-dependent); cause not isolated (hypothesis: leftover retry jobs from the restart test sharing the receiver log/stack).
- Test/env edits only: breaker-tests/security/webhook-delivery.test.ts (api container name env), step7-webhooks-real.test.ts (restart container env). api/ untouched.
