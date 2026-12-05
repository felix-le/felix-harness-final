# break-J7-security
Verdict: PASS, no findings. 16 tests in breaker-tests/security/refunds.test.ts, 16 pass / 0 fail / 0 skipped (ran, API_URL=http://localhost:8081).
Covered: cross-org/buyer/anon refund (404/404/401), staff 403, amount tampering ignored, foreign/unknown/duplicate ticket ids, type confusion, bad keys, idempotency reuse across orders/orgs, parallel over-refund (X10), ledger authz, cursor injection, limit abuse, read-only/mass assignment, summary arithmetic, free-order refund.
Repro example: curl -X POST $API/api/orgs/$ORG/orders/$ORD/refunds -H "Authorization: Bearer $STAFF" -H "Idempotency-Key: k1" -d '{"ticket_ids":["..."]}' -> 403.
Not covered: guard proof (not T1 run here), event-cancel cascade races (X11/X31).
