# Break J9 (test-breaker): check-in, attendees, CSV export
Target: http://localhost:8083 (compose -p j9), branch job/J9-checkin-attendees-export @39d791d. Tier: ran.
Files: breaker-tests/checkin.test.ts (13), breaker-tests/attendees.test.ts (16), routes.ts PROFILE (contended = parallel check-in of one code). Raw: work/raw/breaker-J9-test.txt.

## Verdict: 1 FAIL (J9), 28/29 of my tests pass
Full suite run: 390 passed, 8 failed, 3 skipped (401). The 3 skipped are webhooks (1 in security/webhooks, 2 in webhooks.test.ts) = NOT RUN. The 7 other failures are NOT J9, harness env: orders.test.ts needs DC_PROJECT=j9 WT_RUN=<wt-J9/run> (rerun: 41/41 pass); expiry.test.ts needs EXPIRY_HOLD; framework oversize-Content-Length test assumes BODY_LIMIT 10240 (stack uses 131072, run with BODY_LIMIT=131072).

## F1 (medium, R112/contract) check-in on a cancelled event returns 409 `event_cancelled`, not `ticket_void`
Repro (SQL stands in for the cancel cascade, which has no route yet): void all tickets of an event, set events.status='cancelled', then
`curl -X POST $B/orgs/$O/events/$E/check-in -H "authorization: Bearer $T" -H content-type:application/json -d '{"code":"<code>"}'`
Expected: 409 `ticket_void` (contract/spec list only already_checked_in, ticket_void; cascade voids every ticket, checked-in too).
Actual: 409 `event_cancelled` (checkin.ts:33 explicit branch before the UPDATE; code not in contract). Also fires for a ticket still `valid`, where 409 is right but the code is undocumented.
Test: checkin.test.ts "event cancelled (SQL)".

## Guard proof (ran)
Break: checkin.ts:30 removed `AND status = 'valid'` from the conditional UPDATE (proof worktree, port 8089 because 8082 is in use by another job). Result: 6 tests fail for that reason (100 parallel check-ins: 100 x 200 instead of 1; second check-in 200 not 409; void ticket checked in 200; 60 vs 30 successes). Proof stack and worktree removed. `git diff --exit-code run/api/` = 0.

## Covered and passing
check-in: shape and field list, owner and staff, 401/404 (non-member, attendee, other org, other event, unknown code), 404 before 400, 400 for 9 bad code shapes + bad JSON + text/plain, 128-char code ok / 129 -> 400, case-sensitive code, whitespace code, LIKE/SQLi codes, void -> ticket_void, removed staff 404, X8 100 parallel -> exactly 1x200 + 99x409 already_checked_in, 60 parallel over 30 codes -> 30 x 200, checked_in_at stable, 409 does not echo the code.
attendees: shape, oldest-first, all statuses, scope per event, q case-insensitive name/email, % _ \ literal (incl. `\%`, `%%`, `p%e`), q 200/201, repeated q, NUL q -> 400, 404 before 400, limit/cursor walk (7 items by 3), default 50 / cap 100, bad limit/cursor 400, cursor of other event / other q / tampered / org-events list -> 400, stable under inserts.
CSV: content-type, attachment, nosniff, header, CRLF, RFC 4180 round-trip (quotes, commas, LF, CRLF, unicode), all statuses, empty = header only, staff ok, 401/404, X61: leading space/TAB/NBSP/EM SPACE/CR/LF before = + - @ in name, email (+ = -) and ticket_type (@SUM) all prefixed `'`; status/id/timestamp untouched; 200-char name, 61 rows.

## Questions (contract silent / spec)
Q1 Attendee list items include ticket `code` (maker exposes). Spec says "tickets with holder and status"; the contract ticket shape includes `code`; neither forbids it, so not a defect. Risk: any staff can read every code (staff can check in anyone anyway). Webhooks strip code per contract. Judge may decide.
Q2 Cancel, pay and refund routes do not exist in this worktree (J6 parallel): void/cancelled cases were driven by SQL; refund -> ticket_checked_in and cancel + parallel check-in (X31) are NOT RUN.
Q3 CSV leading char ​ / BOM is not neutralised (not in contract list; Excel does not treat it as formula start). Not a failure.

## Re-run 1 (2026-12-05 12:20)
Target http://localhost:8083. F1 (check-in on cancelled event -> 409 ticket_void): FIXED. checkin.test.ts 13/13 pass, security/checkin.test.ts 15/15 pass, 0 skipped. Command: API_URL=http://localhost:8083 vitest run checkin (tier ran).
