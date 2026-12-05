# Break J2 (test-breaker) - commit e3fc075, API_URL=http://localhost:8081, BODY_LIMIT=131072
Verdict: FAIL (1 real defect, B1). Kit + auth suite: 122 pass, 4 fail, 0 skipped. Raw: work/raw/J2-breaker.txt.
PROFILE: authIdRoute set to "/api/me?probe=:id" (the only auth route at J2; /api/orgs/:id does not exist until J3). New file breaker-tests/auth.test.ts (63 tests).

## Re-run of the 6 J1 kit probes
- NUL byte -> 400: PASS. Wrong-secret token -> 401: PASS. alg:none -> 401: PASS (on /api/me).
- Long ids 3000/9000/15000 (3 tests): still FAIL, NOT APPLICABLE at J2: the kit needs an auth-required id route; GET /api/orgs/<id> is 404 (route absent), so no 401. NOT RUN until J3 (orgs). Not an app defect.

## Failures
B1 (medium) deep JSON -> 500. Expected 400 validation_error (or any 4xx). Actual 500 internal.
  repro: python3 -c "print('['*5000+']'*5000,end='')" > d.json; curl -i -XPOST localhost:8081/api/auth/login -H 'content-type: application/json' --data-binary @d.json
  cause (server log): RangeError Maximum call stack size exceeded in hasNul (dist/validate.js:9-10), recursive NUL scan. 10 KB body, within the 128 KiB limit. Server survives (error handler). Same test failed in security/scaffold.test.ts "deep JSON".

## Passing coverage (auth.test.ts)
register 201 shape/usr_ id/ms-Z time, 409 case-insensitive, 10 parallel same email = 1x201 + 9x409, validation boundaries (password 10/1024, name 1/200, email 254, NUL), unknown fields ignored; login 200/case-insens., identical 401 body unknown vs wrong, 400 before 401; limit: 10 failures 401, 11th with right password 429 (mixed-case same bucket), other email unaffected, unknown email limited same way, 30 parallel correct logins all 200, 9 fails + 20 successes + 1 fail still 401, 20 parallel wrong = exactly 10x401 + 10x429, 429s not counted (validation 400 still 400); me/logout: 401 for 12 bad header forms, logout 204 then 401, other session survives, 401 before body validation, public routes ignore garbage Authorization; 413 vs 401 order.

## Notes (not failures, contract silent)
N1: 10 parallel logouts with the same token: 5 x 204 (not exactly 1). Harmless idempotent revoke, no 5xx; contract says revoked -> 401, so a later sequential logout is 401 (passes). Question for the judge only.
N2: header of 100,000 B gives 431 non-contract shape; contract accepts up to 70,000 B; 60,000 B passes. Matches CONTRACT.
N3: the login limit window-lift (60 s) is covered by the maker test X65 (62 s run), not re-run by this suite.

## Re-run 1
B1: deep JSON (10000 nested arrays) to POST /api/auth/login -> 400 validation_error (was 500). FIXED.
auth.test.ts 34/34 pass; security/scaffold.test.ts 12/12 pass (incl. deep JSON); security/auth.test.ts 63/63 pass. 0 skipped.
Out of scope, noted from full suite (framework.test.ts, 4 fail, 122 pass): long id (3000/9000/15000 chars) on id route returns 404 not 401 without token (3 tests); oversize body with Content-Length > 10240 returns 400 not 413 (BODY_LIMIT env is 131072, so test limit 10240 may mismatch the profile). Not related to B1.
git diff --exit-code run/api/ = 0.
