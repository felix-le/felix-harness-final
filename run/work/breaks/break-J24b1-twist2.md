# Break J24b1 (seat output), branch job/J24b1-twist2-seat-output @317f396
Verdict: PASS, no failures. Tier: ran. Stack j24b1:8094, torn down with down -v.
- New: breaker-tests/seat-output.test.ts (4 tests): check-in seat / null; attendee list seat / null, role matrix (staff 200, non-member 404, no token 401, csv too); CSV header `seat` after `ticket_type`, 7 columns, seat cell, empty for unseated, label "-B2"/"-5" neutralised to "'-B2" (labels allow a leading hyphen).
- Old tests updated for new header/7 columns/seat key: attendees.test.ts, checkin.test.ts, security/checkin.test.ts (ticket key lists made arrayContaining; they were already stale after J22).
- Run: attendees, checkin, seat-output, security/checkin: 4 files, 48 passed, 0 failed, 0 skipped (work/raw/break-J24b1-run.txt).
- Guard proof: api/src/routes/attendees.ts CSV query with `t.seat` removed from select -> seat-output CSV test fails ("expected '' to be 'A1'"); reverted, `git diff --exit-code api/` exit 0 (work/raw/break-J24b1-guard.txt).
- NOT RUN: full suite (other specs hardcode other worktrees' docker projects, e.g. j13/j17b); only the 4 relevant files.
