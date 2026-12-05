# break-J8-security (waitlist)
Verdict: no break found. 8 pass, 0 fail (breaker-tests/security/waitlist.test.ts, tier ran, API_URL=http://localhost:8081).
Covered: draft/unknown/foreign-tt/anonymous/bad-token join, not_sold_out, double join (15 parallel: one 201), cross-user GET/DELETE 404, positions private (no email/user_id), mass assignment, __proto__, SQLi/junk path ids, promotion to first waiter only, queue-jump by new buyer 409, 30 parallel joins unique positions, join/release race, no waiter email in public/staff responses.
NOT RUN: cancelled-event join and waitlist cleanup on event cancel (event cancel is job J13, route absent).
Repro style: curl -X POST $API/api/events/$E/ticket-types/$T/waitlist -H "authorization: Bearer $TOKEN"
