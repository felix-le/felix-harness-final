# break-J18-security
Verdict: no break found. 12/12 tests pass in breaker-tests/security/lead-money.test.ts (API_URL=http://localhost:8081, DC_PROJECT=j18). Tier: ran.
Covered: lead of A refunding sibling/ancestor/no-team orders (404 for invisible, 403 for visible no-team; no state change); foreign-event tickets 400; ancestor lead covers descendants; member/staff 403; cross-org 404; idempotency key reuse across leads (no replay/leak); mass assignment, type confusion, SQL/NUL ids; ledger scope + summary = items sum; owner cursor replayed by lead; tampered cursors; limit/filter params; demoted/removed lead with cached cursor and old key (403); event moved off team.
Note (not a defect): no-team event order refund by non-lead team lead = 403 (visible, not led), consistent with spec "403 if they can see".
Not tested: NUL in Idempotency-Key header (client refuses to send). git diff --exit-code run/api/ = 0.
