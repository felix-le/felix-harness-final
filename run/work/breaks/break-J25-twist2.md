# Break J25 twist 2 transfers (ran, API_URL http://localhost:8091, branch job/J25-twist2-transfers f8f815b)
Suite: breaker-tests/transfers.test.ts, 22 tests: 22 pass, 0 fail, 0 skipped. Raw: work/raw/break-J25-transfers.txt.
Covered: happy path, code hiding on order views, me/tickets, attendees/CSV, imported ticket, error order 404>400>409, ticket_void, ticket_checked_in, transfer_closed (started, cancelled), limit at 4th, case-insensitive holder and to_email, anon 401, long/garbage id 404, IDOR, mass-assignment, races (double transfer x5 rounds of 8, vs old-code check-in x12, vs refund x12, chain, vs event cancel): no 5xx, exactly one winner.
Guard proof: dropped `t.status = 'valid'` at api/src/tickets/transfer.ts:41 in a temp worktree; 3 tests failed (void, checked_in, refund-then-transfer got 200). Raw: work/raw/break-J25-guardproof.txt. Torn down.
Defects: none.
Questions (contract silent): to_email is trimmed server-side (" x@y.zz\n" accepted as x@y.zz). Spec does not say.
`git diff --exit-code api/` exit 0. Not run: 503/lock-timeout test (M8), webhook ticket.transferred emit, holder-predicate guard proof (the lock query and UPDATE both carry it).
