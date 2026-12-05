# G3 test-breaker, clean clone of origin/main c1256ce (ran, 2026-12-05 16:26-16:46 EST)
Verdict: no product defect. 1 stale breaker test, 3 test-env/flake items, 1 recurring timing flake (D1). Capacity: all 13 rows PASS (docs/CAPACITY.md section 4).

Clean machine: fresh `git clone` to scratchpad, no .env, main stack stopped (volumes kept), `docker compose up --build -d` on :8080, /health 200. README curls (raw `work/raw/g3-curl.txt`): health 200, register 201, login 200, /api/me 200, /api/me without token 401 `{"error":{"code":"unauthenticated",...}}`.

## Results
| Suite | Pass / Fail / Skipped | Raw |
|---|---|---|
| Maker `docker compose run --build --rm test` (2 runs) | 535 / 2 / 0 each run; failing tests differ per run (run 1: webhook-delivery X52; run 2: webhook-attempts J29 `expected 4 to be 5`, webhook-delivery X48) | g3-maker.txt |
| Breaker, main stack (excl. expiry/waitlist/promo + 3 receiver files) | 828 / 3 / 44 | g3-breaker-main.txt |
| Same 4 failing files rerun with env fixed, x3 | 193 / 1 / 0 each | g3-breaker-rerun1-3.txt |
| Small-hold stack (ORDER_HOLD_SECONDS=2): expiry, waitlist, security/waitlist, promo | 82 / 0 / 0 | g3-breaker-smallhold.txt |
| Receiver files, run one at a time | security/webhook-delivery 6/0/0; webhook-transfer 5/0/0; step7-webhooks-real 4/1/0, then 5/5, 5/5; J12 webhook-delivery.test.ts 9/1/0 | g3-breaker-webhooks-seq.txt |
| Receiver files run together (invalid: shared receiver log, files interfere) | 11 / 5 / 10 | g3-breaker-webhooks.txt |

## Failures
- B1 (stale breaker test, low): `breaker-tests/events.test.ts:115` expects ticket_type keys without `seated`; CONTRACT.md:45 lists `seated`. Repro: `npx vitest run events.test` (3 of 3 runs). Expected: test follows CONTRACT. Actual: key list missing `seated`. Not an API defect.
- B2 (test env, none): `security/event-scope.test.ts` (41 tests skipped at load) and `security/event-cancel.test.ts:108` hardcode DB container `s7b-db-1`. Pass with `J17B_DB=<proj>-db-1 DB_CONTAINER=<proj>-db-1` (rerun green). README documents DC_PROJECT/WT_RUN only; the two env names are undocumented.
- B3 (test false positive, low): `security/step7-short` "fees/tax overflow bounds" failed once with `response leaks internals (/\bpg\b/)` on an order body of random base64url ids; 3 reruns green. `expectNoLeak` regex `\bpg\b` can match inside a random id such as `...-pg-...`. Hypothesis (tier hypothesis; leaked text was truncated in the Vitest output).
- B4 (recurring D1, low, load-dependent): webhook retry timing/attempt-count tests flake: maker `webhook-delivery` X52 and X48, `webhook-attempts` J29 (4 of 5 attempts within the test window), breaker `step7-webhooks-real` X52 (1 of 3 runs), J12 `webhook-delivery.test.ts` X52 (gap 7.04 s where base 1 s gives 4 s, limit 4.5 s). Each passes on rerun. Repro: `docker compose run --build --rm test` twice. Expected: retry gaps base x 2^(n-1) within the tolerance. Actual: occasional extra delay of several seconds. Product impact unknown: a retry later than the schedule; hidden tests with tight timing could notice.
- Running the 3 receiver files in parallel on one receiver gave 5 failures (51 hits on a shared `/fail-r` path); sequentially they pass. Test isolation issue, not API.

## NOT RUN
- breaker-tests/manual/db-stop.test.ts (manual, never part of a suite run).
- Maker suite not re-run a third time to isolate B4.
- Load test `npm run test:load`: no `breaker-tests/load/*.test.ts` exists; capacity measured by the new `breaker-tests/load/g3-capacity.ts` (node script, not a Vitest file).

## Capacity (fresh DB, same machine as client; M4 Max 16 cores) raw `work/raw/g3-capacity.txt`
Sustained 150.0 RPS x 60 s: 9,000 ok, p95 6.7 ms. Spike 400.0 RPS x 10 s with 8 processes: 4,000 ok, p95 15.1 ms, send lag p95 1.36 ms. 5xx 0. Race 200 on 50: 50 x 201 / 150 x 409, drain 501 ms (2.5 ms per write). Idempotency 100 same key: 1 order. Pay x20: 1 payment. Check-in x100: 1 success. Argon2 about 302 hashes/s. DB 37.99 MB to 42.65 MB, rows 35,334 to 43,134. Largest body 24,992 B. CPU at spike api 28%, db 57% (db close to the 60% target). Invariants I1, I2, I3, I3b, I4, I7, I11: 0 rows. Health 200.

`git diff --exit-code api/` = 0. Stacks restored: main repo :8080 back up (/health 200); clone stacks down -v.
