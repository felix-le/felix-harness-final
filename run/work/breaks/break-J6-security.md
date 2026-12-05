# break-J6-security

Tests: breaker-tests/security/pay.test.ts (16 tests; 15 pass, 1 fail). Verdict: no exploitable hole in order read/pay/cancel; one contract gap.

## Finding 1 (medium, contract gap): GET /api/orgs/{orgId}/ledger not implemented
Owner gets 404 and unauthenticated gets 404 (contract: 200 for owner, 401 without token).
Repro:
  curl -i http://localhost:8081/api/orgs/<orgId>/ledger            # 404, expected 401
  curl -i -H "Authorization: Bearer <owner>" http://localhost:8081/api/orgs/<orgId>/ledger   # 404, expected 200
Consequence: ledger mass assignment, summary arithmetic (gross = sum of paid totals) and ledger cursor injection are NOT verified (tier: not run for those parts). May belong to a later job; confirm.

## Passed (ran)
IDOR read/pay/cancel by attendee and other-org user: 404, no ticket code/holder leak; org owner: read 200, pay/cancel 403 and order untouched; junk/5000-char/SQLi ids: 404; amount/status/user_id/paid_at body fields ignored; card types, 10k digits, NUL, injection: 400 and card never echoed; 402 decline stays pending; 20 parallel pay: exactly one 200; pay-after-cancel and cancel-after-pay 409; pay-vs-cancel race consistent; 400 before 409; org orders list hides other orgs; cross-list/cross-org cursor 400; limit/cursor/SQLi query strings never 5xx; /health 200 after run; git diff run/api/ = 0.
