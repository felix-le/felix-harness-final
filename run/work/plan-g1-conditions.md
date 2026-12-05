# G1 conditions C-1..C-5 and Missed M1..M15: exact edits (diffs only)

Format: FILE:line, `OLD` -> `NEW`. Line numbers are as read at this commit. Evidence tier `read`.

## C-1 One check order for order create and pay (docs/CONTRACT.md)
1. CONTRACT.md:12, replace the whole line:
   OLD `**Order create check order (N15 decided):** `401` -> idempotency lookup (replay original / `409 idempotency_conflict`) -> `404` event -> `400` -> `409 sales_closed` -> `409 sold_out`.`
   NEW `**Order create check order (N15 decided, single source; same as :106):** `401` -> `404` event -> `400` (header, items, tt of another event, max_per_order) -> idempotency lookup (replay original 201 / `409 idempotency_conflict`) -> `409 sales_closed` -> `409 sold_out`. **Pay check order (D21, X20):** `401` -> `404` -> `403` -> `400 invalid_card` -> `409 invalid_order_state` -> `402 payment_declined`.`
2. CONTRACT.md:99 (pay row, Errors cell): keep the cell, append ` Order of checks: 404 -> 403 -> 400 -> 409 -> 402 (see :12).`
3. CONTRACT.md:106 stays unchanged (it is the reference text). Test: `tests/orders.test.ts > check order` (J5): unknown event + bad key = 404; bad items + existing key with other body = 400; replay with same body after event moved to sales_closed = original 201 is NOT guaranteed, so the test only asserts 400-before-idempotency and 409-last. `tests/payments.test.ts > pay check order` (J6) asserts 404, 403, 400, 409, 402 one case each.
4. work/domain/contract-decisions.md: where N15 is described, replace any text that puts idempotency before 404 with ":12".

## C-2 Job order for X62 / X67 and expireDue (work/plan.md, CONTRACT.md, invariants.md)
1. plan.md:283 (J6 Files): remove `expiry.ts` from `api/src/orders/{pay,cancel,expiry,read}.ts` -> `api/src/orders/{pay,cancel,read}.ts`. J6 keeps `api/src/jobs/sweeper.ts` (calls `expireDue` from J5) and `tests/expiry.test.ts`.
2. plan.md:281 (J5 Files): `api/src/orders/{create,idempotency,tickets}.ts` -> `api/src/orders/{create,idempotency,tickets,expiry}.ts`. `expireDue(tx, ticketTypeIds)` in J5: under the ticket-type lock, `UPDATE orders SET status='expired' WHERE status='pending' AND expires_at <= clock_timestamp() ...`, then calls `inventory.onInventoryReleased(tx, ids)` (a no-op stub until J8). It does not read `waitlist_entries`.
3. plan.md:295, replace:
   OLD `- J5/J6/J8/J10: `expireDue` under lock; test `tests/expiry.test.ts > expired hold feeds waitlist before new buyer` (X67).`
   NEW `- J5: creates `expireDue`; test `tests/expiry.test.ts` (J5 adds the file, J6 extends it) `expired hold frees units for the next buyer under lock`. J6: sweeper calls `expireDue`; test `sweeper materialises expiry`. J8 (only): `tests/waitlist.test.ts > expired hold feeds waitlist before new buyer` (X67), polls <= 2 s (M9).`
4. plan.md:297, replace the tail `; `import.test.ts` import respects waitlist and races (X62).` with `; `import.test.ts` import races with parallel orders, all-or-nothing (X62, no waitlist, J10). J8 adds `tests/waitlist.test.ts > import respects waitlist (X62)`: the J8 maker calls the J10 import route (J10 is merged before J8).`
5. CONTRACT.md:13, replace `public `remaining` returns 0 while the waitlist is non-empty.` with `after J8, public `remaining` is 0 while the waitlist is non-empty as a consequence of I12 (release and promotion run in one transaction); the public query never joins `waitlist_entries`.`
6. invariants.md:18 (I12 enforcement): append `; proving tests: X62 waitlist half and X67 live in tests/waitlist.test.ts (J8)`.
7. attack-cases.md X62, X67: change the "job" cell to J8 (X62 also J10 for the non-waitlist half).

## C-3 Owners for stubs, helpers, loop runner (work/plan.md)
1. plan.md:276 (J1 Files): append `api/src/jobs/loop.ts` (`runLoop(name, fn, intervalMs)`: try/catch around `fn`, logs, always re-arms, `unref`, stop handle for tests), `tests/helpers/http.ts` (request client, register/login), `tests/helpers/db.ts` (DB reset by `TRUNCATE`, pool). J1 test list adds `tests/loop.test.ts` (a throwing `fn` is called again).
2. plan.md:277-288: each job adds `tests/helpers/<job-slug>.ts` for its own fixtures (org, event, ticket type, order builders) and never edits `http.ts`/`db.ts` after J1. Parallel pairs therefore stay file-disjoint. J3 adds `tests/helpers/orgs.ts`, J4 `events.ts`, J5 `orders.ts`; later jobs import them read-only.
3. plan.md:280 (J11 Files): append `api/src/outbox-stub.ts` (J11 replaces the body with `emit`; the exported signature stays).
4. plan.md:287 (J8 Files): append `api/src/inventory-stub.ts` (J8 replaces the body with `onInventoryReleased`; signature unchanged).
5. plan.md:283 (J6 Files): sweeper uses `api/src/jobs/loop.ts`. plan.md:282 (J12 Files): worker uses `api/src/jobs/loop.ts`. Neither edits it.
6. plan.md:303 last sentence: append `Both stubs are listed in the Files of the job that fills them; no other job edits them.`

## C-4 Total lock order, 40P01 retry, J13 race test (plan.md, invariants.md, CAPACITY.md)
1. plan.md:246, replace the first sentence:
   OLD `Lock order everywhere: ticket types (ascending id) → org row (members only) → orders/tickets rows (ascending id).`
   NEW `Lock order everywhere (one total order): event row → ticket types (ascending id) → org row → orders/tickets rows (ascending id). Event cancel takes the event row `FOR UPDATE`. Order create, import, waitlist join, pay, refund and check-in take the event row `FOR SHARE` first, then re-check `status='published'` (and not started where the spec says so) under that lock; a cancelled event returns the normal 404/409. Cancel takes the org row `FOR KEY SHARE`-or-stronger only after the ticket types. `withTx` retries `40P01` and `40001` up to 3 times with 10-50 ms jitter, then answers `503 service_unavailable`, never 500.`
2. plan.md:267 (invariants summary, State machine line): append `; I21 holds because every state-changing path locks the event row first (FOR SHARE vs cancel FOR UPDATE)`.
3. plan.md:300 (J13): append `; test `event-cancel.test.ts > cancel races with 50 parallel order creates, 20 pays, 10 refunds, 20 check-ins`: 0 responses with 5xx, I1, I4, I21 queries hold afterwards, no pending order or valid ticket on the cancelled event. J1 owns `withTx` (`api/src/db.ts`) with a unit test that a forced 40P01 is retried`.
4. invariants.md:27 (I21 enforcement): replace `single transaction (event row lock → ticket-type locks → bulk updates)` with `single transaction (event row FOR UPDATE → ticket-type locks asc → org → bulk updates); every competing path holds the event row FOR SHARE first (plan.md:246)`. Proving test column: add `J13 race test`.
5. CAPACITY.md:103 (Locking row) value: append `; event row first (FOR SHARE, FOR UPDATE for cancel), deadlock retry max 3`. Derived from §2e Concurrency row (switch trigger "deadlock retries > 0" stays).

## C-5 Minimum README / HARNESS / DECISIONS in J1 (T1 floor) (plan.md)
1. plan.md:276 (J1 Files): replace `(pointer stubs, A40)` with `(real minimum, not stubs, A40): README = architecture paragraph, `docker compose up`, how to run tests (`docker compose run --build --rm test`), known limitations list; HARNESS.md = setup + file map; DECISIONS.md = every D, A and N row of the decision table with the chosen option and spec line`. J1 R ids: change `R144 (pointer files)` to `R144a (minimum content)`.
2. plan.md:290 (J15): `R144 (README, HARNESS, DECISIONS content), BEYOND-SPEC, TRACEABILITY` -> `R144b (polish only), BEYOND-SPEC, TRACEABILITY`. Tier stays T3 (polish only).
3. plan.md:310 (§6 ranking item 1): replace `R144 content polish (README/HARNESS/DECISIONS prose; pointer stubs from J1 stay).` with `R144b polish, BEYOND-SPEC prose, TRACEABILITY formatting. R144a (J1 minimum README/HARNESS/DECISIONS) is T1 and never cut.`
4. Scribe appends one DECISIONS.md row per job and gate boundary (accepted risks included). docs/TRACEABILITY.md: R144 split into R144a (T1, J1) and R144b (T3, J15).
5. J1 test: `tests/framework.test.ts > root docs exist` asserts README.md, HARNESS.md and DECISIONS.md at repo root are non-empty and README contains the strings `docker compose up` and `Known limitations`.

## Missed M1..M15: owner, test or accepted-risk row
| M | Resolution | Where |
|---|---|---|
| M1 | Pinned test `tests/refunds.test.ts > ticket of fully refunded order is invalid_order_state` + accepted-risk row | J7; DECISIONS row 1 |
| M2 | Pinned test `refund without Idempotency-Key is 400 validation_error` + accepted-risk row | J7; DECISIONS row 2 |
| M3 | J1 sets `http.maxHeaderSize` to 70,000 B in `server.ts`; test `tests/framework.test.ts > 65,000-char id is 404` (X18). CONTRACT.md:21 sentence "Node answers 431 above ~16 KB" -> "headers up to 70,000 B are accepted; X18 uses 65,000 chars". Fallback if Node refuses: cut X18 to 15,000 chars and keep the 431 sentence. Test-breaker re-runs X18 | J1; test-breaker G3 |
| M4 | CAPACITY.md:70 replace `reads ≈ 7 ms; order create ≈ 12 ms` with `reads ≈ 6.0 ms (0.2+0.3+1+4+0.5); order create ≈ 7.5 ms (0.2+0.3+1+5.5+0.5); the earlier 7 and 12 ms were rounded up and kept as conservative`. Update the "≈ 12 ms" in §3 `statement_timeout` row to "≈ 7.5 ms"; config unchanged | CAPACITY |
| M5 | CAPACITY.md:113 append: `The 4/s figure is the worst case (receiver always takes 5 s). The 37/s need is met when the receiver answers in <= 0.5 s (20 in flight / 0.5 s = 40/s, hypothesis); the hidden receiver is local, so G3 measures the real drain of 2,600 events` and §2e Processing "switch when" cell -> `deliveries/s sustained > 37 with receiver p50 > 0.5 s, or > 100/s`. Test-breaker measures drain at G3 (`breaker-tests/webhook-drain.test.ts`) | CAPACITY; breaker G3 |
| M6 | CAPACITY §1: add one line under the table `Source: B1-B3 are hypotheses derived from the spec's 400 RPS peak and a 2,000-orders/day guess; no measured source exists`. §2e Durability row switch cell -> `Real paying users, or volume > 1 GB (§2b: 1.5 GB/year): add nightly pg_dump + WAL archive`. N13 relative `cover_url`: DECISIONS accepted-risk row 3 | CAPACITY; DECISIONS |
| M7 | Orchestrator logs each job's wall time (incl. breakers) in STATUS; cut order J15 polish -> J14 -> T2 clauses; at J8 start, if slack < 30', cut J14 | orchestrator |
| M8 | invariants.md:13 (I7): replace the CHECK text with the exact text of `tickets_checkin_chk` in plan.md (copy verbatim, one source). CONTRACT.md:140 is the only text for `order.paid`; the A32 table text in plan.md is replaced by `see CONTRACT.md:140`. J5 maker uses plan.md migration text | planner (this run's edit list) |
| M9 | J8 test `tests/waitlist.test.ts > promotion after hold expiry within 2 s` polls <= 2 s; breaker X29/X67 same bound | J8; test-breaker |
| M10 | BEYOND-SPEC entries (J15) each with a named test: N5 -> J8 `tests/waitlist.test.ts > cancel while pending`; N6 -> J8 FIFO test (no queue jumping); D27 -> J10 `tests/import.test.ts` (D27 case); A24 -> J7 `tests/refunds.test.ts > amount 0 refund entry`; A38 -> J1 `tests/framework.test.ts > huge strings 400`; N19 -> J1 `tests/framework.test.ts > pool exhausted is 503`; N3 -> J11 `tests/ssrf.test.ts > userinfo in URL is 400` | J1, J7, J8, J10, J11; J15 doc |
| M11 | J1 moves nothing: `package.json` location kept in `run/`; DECISIONS row 4 records the layout difference against JUDGE-RULES §10 #8/#11. Orchestrator runs `python3 tools/check-layout.py --phase g3 --clean-clone` once after J1 and records a `checks.md` row | J1; orchestrator |
| M12 | Scribe corrects STATUS.md:16 and :18 from `git log`, records a `checks.md` row (`git log --oneline -1` vs STATUS) | scribe |
| M13 | Accepted-risk row 5: first commit 7ade3c6 at 10:44:33 ET is before the 10:45 limit; human decided to keep it; risk belongs to the human | DECISIONS |
| M14 | Security-breaker X56/X59 in J10 (already planned); accepted-risk row 6: worst-case 250 MB upload memory (plan.md:315) | J10 breaker; DECISIONS |
| M15 | J1 maker verifies argon2 native build in the Docker image (`tests/secrets.test.ts` hashes once in the test container; J2 re-runs) and `docker compose version` >= 2.20 for `include`, else uses the fallback in plan.md:276; clean-clone check (VERIFY §6) run by the orchestrator after J1 | J1; orchestrator |

## DECISIONS.md rows to add (scribe)
1. M1 N4/D30 refund in fully refunded order = `invalid_order_state`, medium hidden-test risk.
2. M2 A22/D46 refund without `Idempotency-Key` = 400, risk: a helper may omit the key.
3. M6 N13 relative `cover_url`, medium risk.
4. M11 `package.json` in `run/`, differs from JUDGE-RULES §10 layout text.
5. M13 first commit before 10:45, human decision.
6. M14 250 MB worst-case upload memory with hand-written multipart parser (N1).
7. A31 opaque tokens differ from SCAFFOLD.md:22 JWT hint (reason: logout revokes at once, no `@fastify/jwt`).
8. C-4: total lock order and 40P01 retry (max 3, then 503).

## Missed owners (append to the end of work/plan.md)
`## Missed owners (G1 gate)`: C-1..C-5 and M1..M15 are owned as listed in `work/plan-g1-conditions.md`; the planner copies the edits into plan.md, CONTRACT.md, invariants.md and CAPACITY.md in the same run that the orchestrator applies this file.
