# Gatehouse API

A multi-tenant event-ticketing REST API: organisations with roles and nested teams, events with ticket types, orders with holds, payments, refunds, waitlists, check-in, promo codes, fees and tax, reserved seats, ticket transfers and signed webhooks.

**What:** a Fastify + PostgreSQL backend that sells tickets without overselling, built to `Build-spec.md` and its two addenda (teams; promo codes, fees/tax, reserved seats, transfers).
**Run:** `docker compose up` → API on http://localhost:8080 (`GET /health`).
**Test:** `docker compose run --build --rm test` (unit/API) · `npm --prefix breaker-tests ci && npm --prefix breaker-tests test` (black-box, app must be running).

> **Live status:** step 8 docs (J31 webhook worker fix, J32 test DB isolation, J33 docs merged; J34 final docs) · G3 verdict: pending judge re-read (not SUBMIT) · current head: see `git log -1` (a sha written here goes stale) · last green commit: see `work/STATUS.md` · twist 1 (teams) and twist 2 (promo, fees/tax, seats, transfers) built and broken
> Every number links to its source file under `work/raw/` or `work/breaks/`. G3 conditions C1-C5 numbers (clean clone at HEAD 32c2c40, capacity at HEAD, receiver files at HEAD) are in the diagram below; the judge's re-read of them is pending.

Built by Claude Code agents under a maker/breaker harness (harness 2.0.0): overview [docs/HARNESS-OVERVIEW.md](docs/HARNESS-OVERVIEW.md) · [harness.html](harness.html) · [docs/agents.html](docs/agents.html) · [docs/flow.html](docs/flow.html); details: [docs/HARNESS.md](docs/HARNESS.md).

## For judges: run and test with Docker

You need only Docker (with Compose). No Node, no `.env`, no accounts.

```bash
git clone <this repo> && cd <repo folder>
docker compose up                      # builds API + PostgreSQL, applies migrations 000..170
curl -s http://localhost:8080/health   # expect 200 {"status":"ok"}
```

The API base is `http://localhost:8080`; contract: [docs/CONTRACT.md](docs/CONTRACT.md); OpenAPI (paths derived from the contract tables): [docs/openapi.json](docs/openapi.json). Port busy: `API_PORT=8083 docker compose up`. Reset: `docker compose down -v`.

Optional test suites (not needed to judge):

```bash
docker compose run --build --rm test                              # maker suite, self-contained (always --build)
npm --prefix breaker-tests ci && npm --prefix breaker-tests test  # black-box, needs the app running and Node 22+
```

Some breaker files read the database through `docker compose exec` (webhook fire-time, fees/tax, waitlist expiry) and need two env vars: `DC_PROJECT` (the compose project name of the running stack, default `s7b`) and `WT_RUN` (absolute path of the `run/` folder that holds that stack's `docker-compose.yml`). Example: `DC_PROJECT=myproj WT_RUN=$PWD API_URL=http://localhost:8080 npm --prefix breaker-tests test`. The waitlist expiry block also needs a stack started with `ORDER_HOLD_SECONDS=2`. `security/webhook-delivery.test.ts` and `security/step7-webhooks-real.test.ts` need their receiver stack and fail with `fetch failed` without it (tier ran, `work/raw/step7-short-main.txt`); with it they pass ([work/raw/step7-short-webhooks.txt](work/raw/step7-short-webhooks.txt)).

Evidence: [docs/CONTRACT.md](docs/CONTRACT.md) · why each choice: [docs/DECISIONS.md](docs/DECISIONS.md) · twists: [docs/TWIST-LOG.md](docs/TWIST-LOG.md) · requirement to test map: [docs/TRACEABILITY.md](docs/TRACEABILITY.md) · [docs/METRICS.md](docs/METRICS.md)

## Try it in 2 minutes

A fresh database is empty, so the first call is register. Status codes and fields are from [docs/CONTRACT.md](docs/CONTRACT.md) section 2 (tier ran: [work/raw/g3-4-readme-curls.txt](work/raw/g3-4-readme-curls.txt), 200/201/200/200/401).

```bash
# 1. Health, expect 200
curl -s http://localhost:8080/health

# 2. Register, expect 201 {user, token}
curl -s -X POST http://localhost:8080/api/auth/register -H 'content-type: application/json' \
  -d '{"email":"owner@example.com","password":"correct-horse-battery","name":"Owner"}'

# 3. Login and capture the token, expect 200 {user, token}
TOKEN=$(curl -s -X POST http://localhost:8080/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"owner@example.com","password":"correct-horse-battery"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')

# 4. Who am I, expect 200 {user}
curl -s http://localhost:8080/api/me -H "Authorization: Bearer $TOKEN"

# 5. One error case: no token, expect 401 with the standard error body (CONTRACT section 0)
curl -s -i http://localhost:8080/api/me
```

Orgs, events, ticket types, orders and the rest follow the tables in the contract (organisation create: `POST /api/orgs`).

## What is built (tier read: `api/src/routes/`, `api/migrations/`, `docs/CONTRACT.md`)

- Base spec: auth with opaque sessions, orgs and roles (owner, staff), events with DST-aware times, ticket types, orders with idempotency and timed holds, pay, cancel, refunds and org ledger, waitlist with seat promotion, check-in, attendee list and CSV export, CSV import, cover upload, signed webhooks with retries and SSRF guard, event cancel cascade.
- Addendum A, teams (R146-R172): nested teams up to depth 5, team leads, events owned by a team with inherited access (404-first on event routes), leads may refund and see ledger and webhooks of their scope. Routes `api/src/routes/teams.ts`, migrations 110-130.
- Addendum B (R173-R197): promo codes per event ({percent, amount}, window, cap; `api/src/routes/promo.ts`), per-ticket fees and event tax in basis points with integer rounding (migration 140), reserved seats with seat map (`seat-map.ts`, migration 160), ticket transfers between holders (`tickets.ts`, migration 170).
- Integers only: money is cents in BIGINT; contended changes use one transaction with the lock order in [ADR-0001](docs/adr/0001-locking-and-contention.md).

## Architecture

```mermaid
flowchart LR
  client -->|HTTP :8080| api[Fastify API]
  api -->|pg pool| db[(PostgreSQL 16)]
  api -->|outbox, signed POST| hooks[webhook receivers]
```

Routes (`api/src/routes/`) validate with TypeBox, call domain modules (`orders/`, `teams/`, `promo/`, `seats/`, `tickets/`, `waitlist.ts`, `refunds.ts`) that hold the SQL, and every resource query filters by the caller's organisation or ownership. Transactions are opened by `withTx` in `api/src/db.ts`; background loops (hold expiry, webhook delivery) live in `api/src/jobs/`. Decisions: [docs/adr/](docs/adr/).

## API

All 57 endpoints (method and path pairs, one row each in section 2 of the contract; `docs/openapi.json` holds the same 57 operations) are listed with auth, request fields, success and error codes in [docs/CONTRACT.md](docs/CONTRACT.md) section 2 and [docs/openapi.json](docs/openapi.json). Families: auth/me, orgs/members, teams, events/ticket types, public events, orders/pay/cancel, refunds/ledger/waitlist, check-in/attendees/CSV/cover/import, webhooks, promo codes, seat map, tickets and transfers.

## How this was built

Times are ET on 2026-12-05 from `work/logs/`; counts come from the files named in each box; `—` means no number was recorded.

```mermaid
flowchart TD
  spec["Spec intake 10:50<br/>R1-R145, 4 cards (C1-C4)"] --> g1["G1 judge 11:21<br/>conditional approve, 5 conditions, closed 11:24<br/>0 escalations"]
  g1 --> base["Jobs J1-J14 (J1 merged 11:35, J13 merged 13:07)<br/>maker suite 79 at J1, 336 at J13<br/>each job: security + test breaker"]
  base --> t1["Twist 1 received 13:03<br/>Teams, R146-R172"]
  t1 --> g2a["G2 judge 13:18<br/>approve with conditions C1-C3, 0 escalations"]
  g2a --> j1621["Jobs J16-J21 (J21 docs merged 14:02, J20 14:36)<br/>maker suite 431 at J18"]
  j1621 --> s7["Step 7 full break 14:42-15:08<br/>main 763 pass / 0 fail / 13 skip (tests)<br/>security 469 / 3 / 1"]
  s7 --> t2["Twist 2 received 14:53<br/>Promo, fees/tax, seats, transfers, R173-R197"]
  t2 --> g2b["G2 judge 15:03<br/>approve with conditions C1-C5, 0 escalations"]
  g2b --> j2227["Jobs J22-J27 (J22 merged 15:33, J24b2 16:02)<br/>maker suite 535/535"]
  j2227 --> s7s["Short step 7 16:01-16:04<br/>main 687 pass / 12 skip; webhook files ran after: delivery 6/6, transfer 5/5, real emits 4-5/5<br/>small-hold 82/82, cross-feature 2/2, security 26/0"]
  s7s --> docs["Docs: J27 16:05, J15 16:07, doc review round 1<br/>6 pass / 6 fail, fixes in J28"]
  docs --> j31["J31 webhook worker fix, J32 test DB isolation, J33 docs, J34 final docs"]
  j31 --> g3c["G3 conditions C1-C5 at HEAD 32c2c40<br/>clean clone: curls 200/201/200/200/401, maker 537/0/0 with app up<br/>capacity: p95 8.4 ms @150 RPS, 21.9 ms @400 RPS, 0 5xx, invariants 0 rows<br/>webhook receiver files 4/4 green"]
  g3c --> g3["G3 verdict: pending judge re-read"]
```

Sources: [work/logs/](work/logs/) (gate and merge times), [work/gates/](work/gates/) (G1, G2 twist 1, G2 twist 2), [work/breaks/break-step7-test.md](work/breaks/break-step7-test.md), [work/raw/step7-short-main.txt](work/raw/step7-short-main.txt), [work/raw/step7-short-smallhold.txt](work/raw/step7-short-smallhold.txt), [work/raw/step7-short-cross.txt](work/raw/step7-short-cross.txt), [work/raw/step7-short-sec.txt](work/raw/step7-short-sec.txt). The two webhook files (`security/webhook-delivery.test.ts`, `security/step7-webhooks-real.test.ts`) did not start in the short pass (no receiver stack) and were run afterwards with a receiver: webhook-delivery 6/6, webhook-transfer 5/5, real emits 4-5/5 (ran, [work/raw/step7-short-webhooks.txt](work/raw/step7-short-webhooks.txt)); the rerun after the breaker filter fix is in [work/raw/step7-short-webhooks-2.txt](work/raw/step7-short-webhooks-2.txt). G3 sources: [work/breaks/break-G3-test.md](work/breaks/break-G3-test.md), [work/raw/g3-4-maker-clone.txt](work/raw/g3-4-maker-clone.txt), [work/raw/g3-4-readme-curls.txt](work/raw/g3-4-readme-curls.txt), [work/raw/g3-4-capacity.txt](work/raw/g3-4-capacity.txt), [work/raw/g3-5-webhooks.txt](work/raw/g3-5-webhooks.txt). Accepted risks of twist 2: D61-D76, M10-a..c in [docs/DECISIONS.md](docs/DECISIONS.md). Per-job counts: [docs/FINAL-REPORT.md](docs/FINAL-REPORT.md).

Step by step: [docs/TIMELINE.md](docs/TIMELINE.md). Defects found and fixed: [docs/HARNESS.md](docs/HARNESS.md) section 4b.

## Honest limits and accepted risks

Full decision list with reasons: [docs/DECISIONS.md](docs/DECISIONS.md). The ones a judge may trip on:

- Refund in a fully refunded order is `invalid_order_state` (D-G1-1); refund without `Idempotency-Key` is 400 (D-G1-2).
- Promo: a paid-then-refunded order still blocks reuse and counts toward the cap (D62); `promo_code_already_used` is checked before `promo_code_exhausted` (D73).
- Fees and tax summary figures follow D68 (medium risk); `GET /api/tickets/{id}` is holder-only, the buyer and org staff get 404 (M10-a); `to_email` is trimmed (D70); no transfer idempotency (D71).
- A lead moving an event down via an ancestor lead role counts as leading the new team (M6).
- Removing row locks in the refund path is not detectable black-box (M10-b), so that guard is protected by reading, not by a failing test.
- 12 breaker tests are skipped (NOT counted as passed). The 2 webhook files need a receiver stack; they ran with one (see above).
- X52 (receiver saw 9 attempts vs cap 5) was a test artifact, not a defect: the breaker filter overcounted `/fail*` hits; DB rows are exactly 5; `tests/webhook-attempts.test.ts` (J29) proves the cap with 3 workers and lease expiry. D1 (retry gap drift under load; worker polls every 500 ms) is an accepted low risk, owner orchestrator ([docs/DECISIONS.md](docs/DECISIONS.md)).
- Maker suite timing: on the clean clone, webhook-delivery tests failed intermittently (536/1 and 534/3 in [g3-2-maker-1](work/raw/g3-2-maker-1.txt) and [g3-2-maker-2](work/raw/g3-2-maker-2.txt)). Cause: the test service shared the app database. Fixed by J32 (test DB isolation); afterwards 537/0 ([work/raw/g3-4-maker-clone.txt](work/raw/g3-4-maker-clone.txt), [work/raw/g3-3-maker-main-up.txt](work/raw/g3-3-maker-main-up.txt)).
- G3 numbers (clean clone, capacity at HEAD, receiver files) are in the diagram above; the G3 verdict is pending the judge's re-read.
- Harness limits (Bash hole, partial scope check, token proxy, internal judge): [docs/HARNESS.md](docs/HARNESS.md) section 4.

## Docs

[CONTRACT](docs/CONTRACT.md) · [openapi.json](docs/openapi.json) · [DECISIONS](docs/DECISIONS.md) · [BEYOND-SPEC](docs/BEYOND-SPEC.md) · [TWIST-LOG](docs/TWIST-LOG.md) · [TRACEABILITY](docs/TRACEABILITY.md) · [METRICS](docs/METRICS.md) · [CAPACITY](docs/CAPACITY.md) · [TIMELINE](docs/TIMELINE.md) · [FINAL-REPORT](docs/FINAL-REPORT.md) · [HARNESS](docs/HARNESS.md) · [HARNESS-OVERVIEW](docs/HARNESS-OVERVIEW.md) · [ADR](docs/adr/)
