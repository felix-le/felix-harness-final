# Break J25b (ticket.transferred webhook), branch job/J25b-twist2-transfer-webhook @ 9e48f87
Verdict: PASS. 5/5 pass, 0 fail, 0 skipped (tier ran). Stack j25b :8095, receiver on host, WEBHOOK_ALLOWED_HOSTS=host.docker.internal, retry base 1.
Tests: breaker-tests/webhook-transfer.test.ts. Raw: work/raw/break-J25b-main.txt
Covered: real delivery, exactly one per transfer, no `code` anywhere in raw body (old, new), from/to emails lower-cased and correct across two hops; failed transfers (400, 404 non-holder/unknown/anon 401, checked-in, void, limit, closed) emit no webhook_events row; 6 parallel transfers x 6 tickets give exactly 1 winner and 6 events; unsubscribed hook and other org's hook get nothing; lead A / lead B hooks get only their team's events, owner hook gets all.
Guard proof: dropped emit at api/src/tickets/transfer.ts:64 in a temp worktree (:8082): 5/5 fail (raw: work/raw/break-J25b-guardproof.txt). Proof stack and worktree removed; j25b down -v. git diff --exit-code api/ exits 0.
Seams: team_id and event starts_at set by SQL (white-box); webhook_events counts via psql.
No failures. No open questions.
