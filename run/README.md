# <App name>

<one sentence: what this app is, from the spec>

<!-- Keep the title, subtitle, What/Run/Test lines and the Live status block at the top, in this order. The doc-reviewer checks them. This file is Markdown: it follows the reader's GitHub theme (dark/light cannot be forced in md); the dark card theme applies to beginning.html / ending.html / harness.html. -->

**What:** <one sentence from the spec>.
**Run:** `docker compose up` → API on http://localhost:8080 (`GET /health`).
**Test:** `docker compose run --build --rm test` (unit/API) · `npm --prefix breaker-tests ci && npm --prefix breaker-tests test` (black-box, app must be running).

> **Live status:** <step> · Last updated <HH:MM ET> · Last green commit `<sha>` · <n> jobs done · <n> defects found/fixed
> This README is updated in real time during the run, at every job and gate boundary. Every number links to its source file.

Built by Claude Code agents under a maker/breaker harness (harness 2.0.0): overview with the flow diagram and every agent: [docs/HARNESS-OVERVIEW.md](docs/HARNESS-OVERVIEW.md) · [harness.html](harness.html) · [beginning.html](beginning.html) · [docs/agents.html](docs/agents.html) · [docs/flow.html](docs/flow.html); details: [docs/HARNESS.md](docs/HARNESS.md).

## For judges — run and test with Docker

You need only Docker (with Compose). No Node, no `.env`, no accounts, no other setup.

1. Clone and enter the repo:

   ```bash
   git clone <this repo>
   cd <repo folder>
   ```

2. Start everything with one command (builds the API + PostgreSQL, applies migrations):

   ```bash
   docker compose up
   ```

3. Wait until the API is healthy (first build takes a minute):

   ```bash
   curl -s http://localhost:8080/health
   ```

   Expect HTTP 200. The API base is `http://localhost:8080`; the full contract is [docs/CONTRACT.md](docs/CONTRACT.md) and the machine-readable OpenAPI is [docs/openapi.json](docs/openapi.json).

4. Try the endpoints: the copy-paste walkthrough in [Try it in 2 minutes](#try-it-in-2-minutes) below (health → register → login → create → list → one error case, each with its expected status). A fresh database is empty, so the first call is the register call shown there.

5. Optional — run the test suites (not needed to judge the app):

   ```bash
   docker compose run --build --rm test                                  # unit/API tests (self-contained)
   npm --prefix breaker-tests ci && npm --prefix breaker-tests test      # black-box tests (app must be running; needs Node 22+)
   ```

6. Stop / reset:

   ```bash
   docker compose down        # stop, keep data
   docker compose down -v     # stop and wipe the database (fresh start)
   ```

   If port 8080 is busy on your machine: `API_PORT=8083 docker compose up`, then use `http://localhost:8083`.

- Contract (endpoints, error shape, decisions at gates): [docs/CONTRACT.md](docs/CONTRACT.md)
- Why each choice was made: [docs/DECISIONS.md](docs/DECISIONS.md)
- What the mid-day twist changed and broke: [docs/TWIST-LOG.md](docs/TWIST-LOG.md)
- Which test covers which requirement: [docs/TRACEABILITY.md](docs/TRACEABILITY.md)
- Numbers of the run (time, defects, usage) and the summary page: [docs/METRICS.md](docs/METRICS.md) · [beginning.html](beginning.html) · [ending.html](ending.html) · [docs/agents.html](docs/agents.html) · [docs/flow.html](docs/flow.html)

## Try it in 2 minutes

<!-- Filled in step 8 by the docs maker from docs/CONTRACT.md (real paths, field names, error shape). 5–7 copy-paste calls: health → register → login (capture the token) → one authenticated create → one list/get → one error case. State the expected status and the key body fields for each. If the API has no auth (card C1 = none), skip register/login and say so. Use the credential header CONTRACT names for C1 (token → `Authorization: Bearer`; header mode → that header name; roles → also show one forbidden call, 403, as the error case). If the app is not running at review time, the item is NOT RUN with the reason, never passed. A fresh database is empty: say what the first call must be. The doc-reviewer RUNS every example (tier ran) and pastes the real outputs into work/reviews/doc-review-<n>.md. -->

```bash
# 1. Health — expect 200
curl -s http://localhost:8080/health

# 2. Register — expect <201/200> with <fields>
curl -s -X POST http://localhost:8080/<register-path> -H 'content-type: application/json' -d '{<body>}'

# 3. Login and capture the token — expect <200> with <token field>
TOKEN=$(curl -s -X POST http://localhost:8080/<login-path> -H 'content-type: application/json' -d '{<body>}' | <extract token>)

# 4. Authenticated create — expect <201> with <fields>
curl -s -X POST http://localhost:8080/<create-path> -H 'content-type: application/json' -H "<credential header from CONTRACT, e.g. Authorization: Bearer $TOKEN>" -d '{<body>}'

# 5. List / get — expect <200> with <fields>
curl -s http://localhost:8080/<list-path> -H "Authorization: Bearer $TOKEN"

# 6. One error case — expect <4xx> with the CONTRACT error shape
curl -s http://localhost:8080/<path-that-fails> -H "Authorization: Bearer $TOKEN"
```

## Architecture

```mermaid
flowchart LR
  client -->|HTTP :8080| api[Fastify API]
  api -->|pg pool| db[(PostgreSQL)]
```

<2–3 sentences: layers (route → service → repository), where auth, validation, ownership and transactions live.>

## API

<!-- Filled in step 8 from docs/CONTRACT.md. One row per endpoint: What = what it does in one line; How = auth + key request fields + one example call (or a pointer to Try it above). Full schemas, error codes and edge cases stay in CONTRACT/OpenAPI — link, do not copy. The doc-reviewer runs the examples. -->

| Method | Path | What | How (auth + example) | Success | Errors |
|---|---|---|---|---|---|


## How this was built

<!-- Filled in step 8 by the docs maker from the log, git log and work/checks.md. Real numbers of THIS run only; the doc-reviewer checks each number against its source. The Live status block at the top is updated at every job/gate boundary (scribe rhythm, same as STATUS); this table is the final record. -->

| Time ET | Step | Result |
|---|---|---|
| <time> | Spec intake | `work/spec.md` saved, <n> requirements, <n> ambiguities |
| <time> | G1 design gate | Cards <C1 mode + Cx>, <n> jobs, <n> review points, <n> escalations |
| <time> | Build jobs | <n> jobs (<n> T1) merged, last green commit `<sha>` |
| <time> | Breakers | <n> defects found, <n> fixed |
| <time> | Twist + G2 | <one line: what changed> (or "no twist") |
| <time> | G3 submit | Tests <pass>/<fail>/<skipped>, tag `submission` |

Step by step with links to the evidence: [docs/TIMELINE.md](docs/TIMELINE.md). Defects found and fixed: [docs/HARNESS.md](docs/HARNESS.md) §4b.

## Honest limits

- <limit> — <why> (full list: [docs/HARNESS.md](docs/HARNESS.md) §4)

## Docs

[CONTRACT](docs/CONTRACT.md) · [DECISIONS](docs/DECISIONS.md) · [BEYOND-SPEC](docs/BEYOND-SPEC.md) · [TWIST-LOG](docs/TWIST-LOG.md) · [TRACEABILITY](docs/TRACEABILITY.md) · [METRICS](docs/METRICS.md) · [CAPACITY](docs/CAPACITY.md) · [TIMELINE](docs/TIMELINE.md) · [HARNESS](docs/HARNESS.md) · [HARNESS-OVERVIEW](docs/HARNESS-OVERVIEW.md)
