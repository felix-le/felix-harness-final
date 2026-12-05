# Break J4 test (events, ticket types, public events) - 12:02

Target http://localhost:8081 (BODY_LIMIT=131072). File: breaker-tests/events.test.ts (36 tests). Raw: work/raw/J4-breaker-test.txt.
Full suite: 225 pass / 1 fail / 0 skipped.

Verdict: PASS for J4 scope. No app defect found.

## Failures
- B1 (not an app bug, kit/config mismatch): framework.test.ts "oversize body with Content-Length (> 10240 B) -> 413". Stack runs BODY_LIMIT=131072 (CONTRACT 128 KiB), kit probes at 10240 B. Severity low. Repro: send 11 KB JSON to POST /api/auth/register, expect 413, got 4xx validation.

## Covered
Create shape/defaults/seconds rule, validation (types, NUL, bounds, chars not bytes, bad dates), DST gap 400 invalid_local_time and fold-earlier for NY, London, Berlin, Sydney, Lord_Howe, Kolkata, Auckland, Sao_Paulo, UTC; PATCH re-validation against stored value and tz; ticket types boundaries, integer/overflow (2^53-1, 2^63, 1e300, huge literals), sales window; publish rules and idempotency, parallel publish; public list/detail (drafts hidden, Authorization ignored, unknown slug empty, injection); pagination 400s, cursor scope; 401 before 404, non-member/cross-tenant 404 before 400; staff allowed; removed staff 404.

## NOT RUN
- Cancel route (R46, job J13) is absent (POST .../cancel -> 404 not_found): cancelled-state 409s, staff 403, public hiding of cancelled events not tested.
- Overselling/remaining after orders: later jobs.

## Guard proof (T1)
Break: run/api/src/routes/events.ts:50 in a proof worktree (project proofj4, port 8092): `e.org_id = $2` replaced by `($2::text IS NOT NULL)` (org scoping removed). Result: 1 failed / 37 passed, red test "non-member / other-tenant 404 everywhere, even with invalid body". Reverted (worktree removed, stack down). git diff --exit-code run/api/ = 0.
Note: $TMPDIR/proof belongs to J11 and port 8082 is the j11 stack; I did not touch them.

## PROFILE
routes.ts PROFILE unchanged (still valid: no event route fits idRoute rule; contended: no contended probe applies in J4 without a non-member token).
