# Final report

**Status: draft, finalised at G3.** Written at about 13:15 ET from `work/logs/`, `work/breaks/` and `work/STATUS.md`. Numbers marked "not run" or "pending" are filled at G3; nothing here is rounded up.

## Scope delivered

Gatehouse API: auth, orgs and roles, events with DST-aware times, ticket types, orders with idempotency and holds, pay and cancel, refunds and ledger, waitlist with promotion, check-in, attendee list and CSV, CSV import, cover images, signed webhooks with retries. Twist 1 (Addendum A): nested teams, team leads, team-owned events with inherited access, lead-scoped refunds, ledger and webhooks (R146-R172). Twist 2 (Addendum B): promo codes, per-ticket fees and event tax, reserved seats with seat map, ticket transfers (R173-R197). Requirements R1..R197 (plan `work/plan.md`).

## Jobs

| Job | Scope | Result |
|---|---|---|
| J1 scaffold | App factory, error shape, compose wrapper, minimum docs | merged; 79 maker tests; security 12/12; clean clone root compose 200 |
| J2 auth | Register, login, sessions, limiter | merged; 129 tests; security 63/63; test-breaker found B1 (fixed) |
| J3 orgs | Orgs, members, tenancy | merged; 147 tests; security 21/21 |
| J4 events | Events, ticket types, public events, DST | merged; 180 tests; security 27/27; test-breaker 36/36 + guard proof |
| J11 webhook registry | Registry, SSRF guard, outbox | merged; 170 tests; security BRK-1 fixed, re-run 68/68; guard proof |
| J5 orders | Create, idempotency, holds, expiry | merged; 203 tests; security 14/14; guard proof (60 sold on 50) |
| J12 webhook delivery | Worker, signing, retries, connect-time SSRF | merged; 212 tests; security 6/6; test-breaker 10/10 + 2 guard proofs |
| J6 pay / cancel | Pay, cancel, order reads, sweeper | merged; 248 tests; security 15/16 (ledger route came in J7); test-breaker 18/18 + expiry 6/6; guard proof |
| J9 check-in | Check-in, attendees, CSV export | merged; 239 tests; security 15/15; test-breaker 28/29, F1 fixed; guard proof |
| J7 refunds / ledger | Refunds, org ledger | merged; 274 tests; security 16/16; test-breaker 27/27; guard proof |
| J10 import / cover | CSV import, cover upload | merged; 257 tests; security 21/21; test-breaker 17/17 + guard proof (42 on 30) |
| J14 perf | Indexes, list p95 | merged; 277 tests; p95 1.2-3.0 ms combined, burst p95 53 ms, 0 5xx; security 293/293 |
| J8 waitlist | Join, leave, promotion | merged; 321 tests; security 10/10; test-breaker + guard proof; F1 fixed |
| J13 event cancel | Cancel cascade | built, in breaker review at time of writing; final result at G3 |
| J16-J21 twist 1 (teams) | Teams, event `team_id`, lead rights, webhook ownership | built and broken in step 7; accepted risks D51-D60, M6 (`docs/DECISIONS.md`) |
| J22-J27 twist 2 | Fees and tax, promo codes, seats, transfers, contract docs | built; maker suite 535/535 on `b8e95d1`; accepted risks D61-D76, M10-a..c |
| Step 7 short break | Main, small-hold, cross-feature, security | 687 pass / 12 skip (2 files need a receiver stack and did not start); 82/82; 2/2; security 26/0 (`work/raw/step7-short-*.txt`) |
| J15 docs | README, HARNESS, FINAL-REPORT, ADR-0002, openapi | updated for both addenda; `docs/openapi.json` added; doc-review pending |

## Defects found by breakers, and fixed

| Defect | Found by | Fixed in | Re-run |
|---|---|---|---|
| Deep JSON body gave 500 (B1 / BRK-1) | test-breaker J2, security-breaker J11 | 4094602, 5e2f312 | pass (depth 5000 -> 400, 30000 -> 413) |
| Check-in on cancelled event did not give 409 `ticket_void` (F1) | test-breaker J9 | 9ca5d2e | pass |
| Public `remaining` above 0 while waitlist non-empty (F1, medium) | security-breaker and test-breaker J8 | 13230bd | pass (3 rounds, 0 bad reads) |

Three real defects, all fixed and re-run. Other breaker failures were environment or test-side (kit `BODY_LIMIT` default, missing receiver stack, a regex false positive, a +700 ms timing artifact).

## Guard proofs

Run: J4 (org filter), J5 (`FOR UPDATE`), J6 (pay status guard), J7, J8 (inventory release), J9, J10 (import lock), J11 (CGNAT), J12 (two). Results are in `work/breaks/`. Not run: J1-J3 guards (tenancy filter, last-owner lock, limiter), J13. The J7 refund lock/status guard is not proven by a failing test (a primary key catches the double refund first).

## Open items

- Ledger p95 not measured with the other lists; the CAPACITY section 4 table is empty until the load run at G3 (not run).
- Stored CSV injection (import then export) not run end to end; cancel cases X17/X24/X25 and webhook cases X52/X54/X55 owned by the full break after J13.
- Breaker test hygiene: kit `BODY_LIMIT` default 10240 vs the 131072 stack; `security/webhook-delivery.test.ts` needs its receiver stack; waitlist (a) +700 ms flake; `tests/events.test.ts` "lists published only" flaky on a reused volume; maker tests share the database with a running `api` container's webhook worker.
- Process deviations: J4 code before tests; J11 and J4 breakers in parallel; one merge cut a worktree from an old `main` (recreated).
- Layout check (`check-layout.py --phase g3`, 12:16): 11 problems, listed in `work/jobs/15.md`; to be cleared or recorded as deviations at step 8.
- METRICS is filled (`docs/METRICS.md`; cells marked "—" have no single source). TRACEABILITY covers R1-R197; rows without a test say `no direct test`.
- Webhook files: did not start in the step 7 short run (no receiver stack); run afterwards with one: webhook-delivery 6/6, webhook-transfer 5/5, real emits 4-5/5 (ran, `work/raw/step7-short-webhooks.txt`; rerun after the breaker filter fix lands in `work/raw/step7-short-webhooks-2.txt`). 12 breaker tests stay skipped.
- X52 (9 attempts seen by the receiver vs cap 5): test artifact, not a defect. The filter overcounted `/fail*` hits; DB rows are exactly 5; `tests/webhook-attempts.test.ts` (J29, 537/537 on cb6d1e6) proves the cap with 3 workers and lease expiry. D1 retry gap drift under load (worker polls every 500 ms): accepted low risk, owner orchestrator (`docs/DECISIONS.md`).
- Harness limits (Bash hole, partial scope check, token proxy, internal judge) are in `HARNESS.md`.
