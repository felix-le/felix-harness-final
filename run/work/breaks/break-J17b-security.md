# break-J17b-security

Verdict: no exploitable break in J17b routes. One precondition gap (not an app bug in J17b scope).

## Finding 1 (precondition, medium): J17a is not on the J17b branch/stack
J17a's `team-events.test.ts` cannot pass against :8082. `POST /api/orgs/{o}/events` ignores `team_id`, so the event returns `team_id: null`.
Repro:
  curl -s -XPOST localhost:8082/api/orgs/$ORG/events -H "authorization: Bearer $T" -H 'content-type: application/json' \
   -d '{"title":"E","timezone":"UTC","starts_at_local":"2031-06-01T10:00","ends_at_local":"2031-06-01T12:00","team_id":"'$TEAM'"}'   # event.team_id == null
Job file says "Rebase on J17a before breakers"; not done. Re-run team-events against a J17a-rebased stack before merge (NOT RUN here).
My tests place events in teams via `psql` on j17b-db-1 (`events.team_id` column exists) as a workaround.

## Attacks run (breaker-tests/security/event-scope.test.ts, 41 tests, all pass; plus event-scope-roles.test.ts 21 pass)
- 404-vs-403 oracle: 17 JSON routes + 6 multipart variants (valid, no file, bad UTF-8, non-image, oversize 1.1 MB/5.3 MB) as uncovered staff: status and body identical to a missing event. No oracle.
- CSV, attendees, `?q=` on uncovered event: 404, no row, no csv headers.
- Org order list: M / lead / no-team staff / owner see correct sets; owner cursor replayed by M and L, tampered/oversize/NUL cursors, event_id/team_id query filters: no leak, no 5xx.
- Order by id, pay, cancel: uncovered staff 404 (even with malformed body), covered non-buyer 403, buyer unaffected. Buyer who is also uncovered staff can still buy, read, pay.
- Check-in: code of uncovered event via covered route == unknown code; via its own route 404; no side effects. Covered / lead check-in works.
- Cover GET public ok, covered PUT ok, uncovered writes leave no trace; event cancel by non-owner 404/403, state unchanged.
- Membership change effective immediately; long / SQL-ish / NUL ids 404, no leak. Health 200 after batch.
