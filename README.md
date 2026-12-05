# Gatehouse API

A multi-tenant event-ticketing backend (organisations, events, ticket types, orders and payments, refunds and a ledger, waitlists, check-in, CSV import and export, covers, signed webhooks). One HTTP JSON API, no frontend. The full behaviour is in `run/work/spec.md`; the endpoint-by-endpoint contract (statuses, codes, check order) is `run/docs/CONTRACT.md`.

## Architecture

One Fastify (TypeScript, Node 22) process and one PostgreSQL 16 database, started together by Docker Compose. The code lives in `run/api/src`: a thin app factory (`app.ts`) that enforces one error shape, the check order 401, 413, 404, 403, 400, 409, security headers and body limits; route files in `run/api/src/routes/` that are loaded automatically; plain SQL migrations in `run/api/migrations/` applied at start under an advisory lock; and `pg` with parameterised SQL only (no ORM). Money is integer cents in `BIGINT`. Ids are opaque prefixed random strings. Lists use keyset pagination with an HMAC-signed cursor. Contended writes (stock, payments, refunds) are atomic inside one transaction with row locks in a fixed order. Background work (order expiry, webhook delivery) runs in the same process through a small loop runner.

## Run it

```
docker compose up --build        # API on http://localhost:8080 (set API_PORT to change the host port)
curl http://localhost:8080/api/health
```

`docker compose up` works from the repository root (the root `docker-compose.yml` includes `run/docker-compose.yml`) and from `run/`. No `.env` file is needed: every setting has a default in the compose file (`ORDER_HOLD_SECONDS` 600, `WEBHOOK_RETRY_BASE_SECONDS` 2, `WEBHOOK_ALLOWED_HOSTS` empty).

## Run the tests

```
cd run
docker compose run --build --rm test      # always with --build, or the old image runs old code
```

The tests start the real app in-process against the compose database and talk plain HTTP to it.

## Layout

See `HARNESS.md` for the file map and `DECISIONS.md` for every choice made where the spec is silent.

## Known limitations

- One API process and one database node: a crash drops in-flight requests until the container restarts; there is no replication or backup (data lives in one Docker volume).
- The login rate limiter and the background loops are in-process; they would need to move to the database before running more than one API replica.
- Uploads (CSV import, cover images) are parsed by a small hand-written multipart reader and held in memory; 50 parallel 5 MiB uploads can use about 250 MB.
- Tokens are opaque session tokens stored in Postgres (so logout revokes at once), not JWTs.
- Webhook delivery is at-least-once: a crash during an attempt may resend.
- Throughput numbers in `run/docs/CAPACITY.md` are estimates until the load test has run.
