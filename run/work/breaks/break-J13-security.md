# break-J13-security
Result: no findings. 8 tests pass (`breaker-tests/security/event-cancel.test.ts`), API_URL=http://localhost:8081, tier ran.
Covered: foreign-org owner / non-member / buyer 404, anon and garbage token 401, staff 403 (state unchanged); SQLi and 15k/65k ids 404; mass-assignment body ignored; 15 parallel cancels = 1x200 + 14x409 event_cancelled; refund after cancel 409 and ledger summary unchanged; pay/cancel of pending order after event cancel 409; parallel cancel+refund+pay no 5xx, net = gross - refunded; webhook_events rows (SQL): own org only, no ticket codes, no foreign org/event ids/emails, exactly 1 event.cancelled.
Repro: curl -X POST localhost:8081/api/orgs/$ORG/events/$EVT/cancel -H "Authorization: Bearer $STAFF" -> 403.
