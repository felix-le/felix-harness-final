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
