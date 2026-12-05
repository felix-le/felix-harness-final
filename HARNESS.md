# Harness: setup and file map

The app was written by Claude Code agents under a fixed flow: makers write code and tests for one job at a time, separate breakers attack the running app, and a judge approves each gate. The rules are in `run/CLAUDE.md`; the flow is in `run/.claude/skills/flow/SKILL.md`. Honest limits of the harness are in `run/docs/HARNESS.md`.

## Setup

```
docker compose up --build                 # from the repo root or from run/
cd run && docker compose run --build --rm test
npm --prefix run/breaker-tests ci         # once, before breaker tests
npm --prefix run/breaker-tests test       # breaker tests against API_URL (default http://localhost:8080)
```

Needs Docker with Compose 2.20 or newer (the root compose file uses `include`).

## File map

| Path | What it holds |
|---|---|
| `docker-compose.yml` | Repo-root entry point; includes `run/docker-compose.yml` |
| `README.md`, `HARNESS.md`, `DECISIONS.md` | Root documents (this file, the run guide, every decision where the spec is silent) |
| `run/docker-compose.yml`, `run/Dockerfile` | The stack: `db` (Postgres 16), `api`, and the `test` service |
| `run/package.json`, `run/tsconfig.json`, `run/vitest.config.ts` | Node project (Fastify, pg, TypeBox, Vitest) |
| `run/api/src/` | App code: `server.ts` (start), `app.ts` (framework rules), `config.ts`, `db.ts` (pool, `withTx`, migrations), `errors.ts`, `ids.ts`, `cursor.ts`, `validate.ts`, `hooks.ts`, `constraints.ts`, `routes/`, `jobs/loop.ts`, and two seams for later jobs (`outbox-stub.ts`, `inventory-stub.ts`) |
| `run/api/migrations/` | SQL migrations `NNN_name.sql`, applied in order |
| `run/tests/` | Maker tests and `helpers/` (`http.ts` request client, `db.ts` reset and pool) |
| `run/breaker-tests/` | Black-box tests written by the breakers (read-only for makers) |
| `run/docs/` | CONTRACT, CAPACITY, DECISIONS (gate log), TRACEABILITY, METRICS, TIMELINE |
| `run/work/` | Flow records: spec, requirements, plan, jobs, gates, checks, domain pack |
