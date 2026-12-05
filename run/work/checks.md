# Checks

Every row has all 7 columns **in this order** (Exit numeric, Tier ∈ {`ran`, `read`, `hypothesis`}, Time `HH:MM`); the scribe validates the order, not pipe count only. Skipped counts are copied from the real Vitest output; skipped > 0 needs a reason (= `NOT RUN`).

| Check | Command | Exit | Pass / Fail / Skipped | Who | Time ET (from `date`) | Tier |
|---|---|---|---|---|---|---|
| J1 RED: tests/{framework,pagination,constraints}.test.ts vs stub modules; first failure `tests/framework.test.ts > health and headers` assertion (status/body mismatch, e.g. 404 vs expected 200 {status:ok}) | `docker compose -p j1 run --build --rm test` | 1 | Fail (74 failed / 5 passed / 0 skipped, assertion failures) | maker J1 | 11:29 | ran |
| J1 GREEN full suite (framework, pagination, constraints) | `docker compose -p j1 run --build --rm test` | 0 | Pass (79 passed / 0 failed / 0 skipped) | maker J1 | 11:32 | ran |
| J1 smoke: GET /health and /api/health on port 8081 | `API_PORT=8081 docker compose -p j1 up --build -d --wait` + curl | 0 | Pass (200 {status:ok}) | maker J1 | 11:32 | ran |
| J1 root check: repo-root compose include | `API_PORT=8081 docker compose -p j1root up --build -d --wait`, curl /health, down -v | 0 | Pass (200) | maker J1 | 11:32 | ran |
| J1 env: ORDER_HOLD_SECONDS=3 shows 3 | `ORDER_HOLD_SECONDS=3 docker compose config` | 0 | Pass (ORDER_HOLD_SECONDS: "3") | maker J1 | 11:32 | ran |
| J1 | security-breaker | scaffold attacks | ran | 12 pass / 0 fail / 0 skipped | breaker-tests/security/scaffold.test.ts | PASS |
| J1 breaker kit (test-breaker) | `BODY_LIMIT=131072 API_URL=http://localhost:8081 npm --prefix breaker-tests test` | 1 | 23 pass / 6 fail / 0 skipped; 6 fails = routes of later jobs missing (work/breaks/break-J1-test.md) | test-breaker J1 | 11:35 | ran |
| J1 clean clone | `git clone` + root `docker compose -p cleanj1 up --build -d` port 8083 | 0 | Pass (/health 200) | test-breaker J1 | 11:35 | ran |
| J2 RED: auth.test.ts + secrets.test.ts before routes | `docker compose -p j2 run --rm test npx vitest run tests/auth.test.ts tests/secrets.test.ts` | 1 | Fail as intended: 48 failed / 1 passed; assertions `expected 404 to be 201`, `expected [404,...] to deeply equal [401,...]`, `expected '' to match /^\$argon2id.../` | maker J2 | 11:37 | ran |
| J2 full suite (incl. framework, pagination, constraints) | `docker compose -p j2 run --build --rm test` | 0 | Pass: 128 passed / 0 failed / 0 skipped (5 files) | maker J2 | 11:38 | ran |
| J2 smoke | `API_PORT=8081 docker compose -p j2 up --build -d --wait`; GET :8081/health | 0 | Pass (200); register 201 | maker J2 | 11:38 | ran |
| J2 security auth attacks | `API_URL=http://localhost:8081 npx vitest run security/auth.test.ts` | 0 | Pass: 63 passed / 0 failed / 0 skipped | security-breaker J2 | 11:41 | ran |
| J2 breaker kit + auth suite | `API_URL=http://localhost:8081 BODY_LIMIT=131072 npm --prefix breaker-tests test` | 1 | FAIL: 122 passed / 4 failed / 0 skipped; B1 deep JSON 500 (hasNul recursion); 3 long-id kit probes NOT APPLICABLE until J3 | test-breaker J2 | 11:44 | ran |
| J2 fix B1 RED: deep JSON login | docker compose -p j2 run --build --rm test (framework.test.ts) | 1 | Fail (expected 500 to be 400) | maker | 11:44 | T1 |
| J2 fix B1 GREEN full suite 129/129 + j2 stack /health 200, deep JSON login 400 | docker compose -p j2 run --build --rm test; curl | 0 | Pass | maker | 11:45 | T1 |
| J3 RED: orgs/members/tenancy tests | docker compose -p j3 run --build --rm test | 1 | Fail (18 failed; e.g. expected 404 to be 201, expected 404 to be 401, expected 404 to be 409) | maker J3 | 11:51 | T1 |
| J3 GREEN full suite 147/147 (incl. auth, framework, constraints) | docker compose -p j3 run --build --rm test | 0 | Pass: 147 passed / 0 failed / 0 skipped | maker J3 | 11:51 | T1 |
| J3 smoke | API_PORT=8081 docker compose -p j3 up --build -d --wait; GET :8081/health | 0 | Pass (200) | maker J3 | 11:51 | T1 |
| J3 security: breaker-tests/security/orgs.test.ts (tenancy, roles, injection) | API_URL=http://localhost:8081 npm --prefix breaker-tests test -- security/orgs | 0 | Pass: 21 passed / 0 failed / 0 skipped; guard proof NOT RUN | security-breaker J3 | 11:52 | ran |
| J4 RED events.test.ts (routes withheld): `expected 404 to be 201`, `expected 404 to be 400` | docker compose -p j4 run --build --rm test npx vitest run tests/events.test.ts | 1 | Fail (assertion on status, as required) | maker J4 | 11:57 | T1 |
| J4 GREEN full suite 180/180 (events 24, time 9, existing 147) | docker compose -p j4 run --build --rm test | 0 | Pass: 180 passed / 0 failed / 0 skipped | maker J4 | 11:58 | T1 |
| J4 smoke | API_PORT=8081 docker compose -p j4 up --build -d; GET :8081/health | 0 | Pass (200) | maker J4 | 11:58 | T1 |
| 12:00 | J4 | security-breaker | breaker-tests/security/events.test.ts | ran | 27 pass / 0 fail / 0 skipped; cancel cases NOT RUN (route absent), guard proof NOT RUN | PASS |
| J4 security-breaker events.test.ts (cancel cases and guard proof NOT RUN) | API_URL=http://localhost:8081 npm --prefix breaker-tests test -- security/events | 0 | Pass: 27 passed / 0 failed / 0 skipped | security-breaker J4 | 12:00 | ran |
| 12:02 | J4 | test-breaker | breaker-tests/events.test.ts (+full suite) | ran | 225 pass / 1 fail / 0 skipped; cancel cases NOT RUN (J13); fail = framework 10240 B body probe vs 128 KiB limit | PASS |
| J4 test-breaker events.test.ts + guard proof (events.ts:50 org scope -> 1 red) | API_URL=http://localhost:8081 npm --prefix breaker-tests test | 1 | 225 passed / 1 failed / 0 skipped (kit body limit probe, config) | test-breaker J4 | 12:02 | ran |
| J11 RED: tests/{ssrf,webhooks}.test.ts vs permissive ssrf stub, no route/migration/emit; first failures `expected true to be false` (http://localhost/ must be blocked), `expected 404 to be 201`, `expected 404 to be 401` | `docker compose -p j11 run --build --rm test npx vitest run tests/ssrf.test.ts tests/webhooks.test.ts` | 1 | Fail (19 failed, assertion failures) | maker J11 | 11:56 | T1 |
| J11 GREEN full suite (10 files) + smoke j11 :8082 /health 200 | `docker compose -p j11 run --build --rm test`; `API_PORT=8082 docker compose -p j11 up --build -d --wait` | 0 | Pass (170 passed / 0 failed / 0 skipped; 200) | maker J11 | 11:57 | T1 |
| 2026-12-05T12:00:43 | J11 | security-breaker | breaker-tests/security/webhooks.test.ts | ran | pass 67 / fail 1 / skip 1 | BRK-1 deep JSON 500 |
| J5 RED: tests/{orders,idempotency,inventory-race,expiry}.test.ts before implementation; first failure tests/orders.test.ts > 201 pending order: expected 201 received 404 (assertion on status) | docker compose -p j5 run --build --rm test npx vitest run tests/orders.test.ts tests/idempotency.test.ts tests/inventory-race.test.ts tests/expiry.test.ts | 1 | Fail (22 failed / 1 passed / 0 skipped) | maker J5 | 12:05 | ran |
| J5 GREEN full suite (14 files incl. orders, idempotency, inventory-race, expiry, events) | docker compose -p j5 run --build --rm test | 0 | Pass (203 passed / 0 failed / 0 skipped) | maker J5 | 12:06 | ran |
| J5 smoke | API_PORT=8081 docker compose -p j5 up --build -d; GET :8081/health | 0 | Pass (200) | maker J5 | 12:06 | ran |
| J5 security orders (14 attack tests; cancelled-event branch NOT RUN) | API_URL=http://localhost:8081 npm --prefix breaker-tests test -- security/orders | 0 | Pass (14 passed / 0 failed / 0 skipped) | security-breaker | 12:08 | ran |
| J5 breaker full suite (orders 27, expiry 5, kit) vs :8081; expiry on :8084 hold=3 | API_URL=http://localhost:8081 npm --prefix breaker-tests test | 1 | 267 passed / 5 failed / 0 skipped (4 expiry = wrong hold stack NOT RUN there, 1 kit 10KB body probe vs BODY_LIMIT 131072); expiry 5/5 pass on hold=3 stack | test-breaker | 12:25 | ran |
| J5 guard proof (drop FOR UPDATE create.ts:53) | proof worktree :8085, orders.test.ts | 1 | Pass (guard effective: 5 oversell tests fail, 60 vs 50 sold; diff api/ = 0) | test-breaker | 12:28 | ran |
| J9 RED (checkin, attendees, csv-export: 12 tests) | docker compose -p j9 run --build --rm test npx vitest run tests/checkin.test.ts tests/attendees.test.ts tests/csv-export.test.ts | 1 | Fail as expected (12 failed; assertion e.g. expected 200 received 404 on check-in/attendees/csv routes) | maker J9 | 12:13 | ran |
| J9 GREEN new tests (12) | docker compose -p j9 run --build --rm test npx vitest run tests/checkin.test.ts tests/attendees.test.ts tests/csv-export.test.ts | 0 | Pass (12 passed / 0 failed / 0 skipped) | maker J9 | 12:13 | ran |
| J9 GREEN full suite (19 files incl. orders) | docker compose -p j9 run --build --rm test | 0 | Pass (239 passed / 0 failed / 0 skipped) | maker J9 | 12:13 | ran |
| J9 smoke | API_PORT=8083 docker compose -p j9 up --build -d; GET :8083/health | 0 | Pass (200) | maker J9 | 12:13 | ran |
| J9 breaker contract+edge+X8+X61 (checkin 13, attendees 16) | `npm --prefix breaker-tests test` (API_URL :8083) | 1 | 1 J9 fail (F1 event_cancelled) / 390 pass / 3 skipped = NOT RUN (webhooks); 7 harness-env fails not J9 | test-breaker J9 | 12:18 | ran |
| J9 guard proof check-in conditional UPDATE (drop `AND status='valid'`, checkin.ts:30) | proof stack :8089, breaker tests | 1 | 6 fail for that reason; api/ diff 0 | test-breaker J9 | 12:18 | ran |
| F1 RED: cancelled-event check-in expected ticket_void got event_cancelled | npx vitest run tests/checkin.test.ts | 1 | Fail (RED) | maker | 12:20 | T1 |
| F1 GREEN full suite | docker compose -p j9 run --build --rm test | 0 | Pass | maker | 12:20 | T1 |
