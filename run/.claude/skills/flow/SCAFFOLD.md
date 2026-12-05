# SCAFFOLD — stack recipe for step 4

App code is written on the day. This file is the recipe the scaffold maker follows.

## 1. Stack and approved packages
| Part | Choice |
|---|---|
| API | Fastify + TypeScript, Node 22 |
| DB | PostgreSQL 16, `pg` + plain SQL migrations (no ORM) |
| Validation | Fastify JSON Schema + TypeBox, **`coerceTypes: false`** |
| Auth | `argon2` + `@fastify/jwt` (HS256, algorithm pinned on verify) |
| Tests | Vitest |
| Logs | pino (Fastify default) |

**Package files at the repo root:** `package.json`, `package-lock.json` and `tsconfig.json` live at the repo root, not in `api/` (compose builds from the root and the Dockerfile runs `npm ci` there). `tsconfig.json` sets `"rootDir": "api/src"` with `"outDir": "dist"`. Root `tests/` holds the maker tests; `api/migrations/` holds the SQL migrations. A root `vitest.config.ts` is optional (job 1 may create it).

Approved packages (approved 01/12):
- Runtime: `fastify`, `@fastify/jwt`, `@fastify/swagger`, `@sinclair/typebox`, `pg`, `argon2`, `pino`.
- Dev: `vitest`, `typescript`, `tsx`, `@types/node`, `@types/pg`.
- **Migrations:** no library. A small script in the server reads `api/migrations/NNN_*.sql` in order, tracks them in a `schema_migrations` table, and runs under an advisory lock.
- **Load tests:** no `autocannon`. Use `parallel()` / `paced()` from `breaker-tests/helpers.ts`; spike with several Node processes (`LOAD.md`).
- **Auth packages** (`argon2`, `@fastify/jwt`) only when card C1 is `token` / `roles`. JWT is the default way, not a contract: the spec defines behaviour only.
- **Escape hatch (one only):** if the spec **requires** something beyond an HTTP JSON API (a static page, a websocket, a scheduled job), the planner may propose **one** extra piece with an estimate (≤ 30'), its risk and a named fallback (e.g. 503 + a DECISIONS row). The judge approves it at G1; otherwise it is not built.
- **Nothing spec-specific in the scaffold:** no routes of the spec; the id type (uuid / integer / code) and the path prefix come from the CONTRACT.
- **OpenAPI:** `@fastify/swagger` generates it from the TypeBox route schemas; an npm script writes `docs/openapi.json`.

Anything else → stop rule.

## 2. docker-compose.yml
```yaml
services:
  db:
    image: postgres:16-alpine
    environment: { POSTGRES_PASSWORD: dev, POSTGRES_DB: app }
    healthcheck: { test: ["CMD", "pg_isready", "-U", "postgres"], interval: 2s, retries: 30 }
    # no host port: the DB is reachable only inside the compose network
  api:
    build: .
    ports: ["${API_PORT:-8080}:8080"]
    environment:
      DATABASE_URL: postgres://postgres:dev@db:5432/app
      JWT_SECRET: ${JWT_SECRET:-}   # empty → the app generates a random secret at start; never commit a default
    depends_on: { db: { condition: service_healthy } }
    restart: unless-stopped
    healthcheck: { test: ["CMD", "node", "-e", "fetch('http://localhost:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"], interval: 3s, retries: 20 }
  test:
    build: { context: ., target: build }   # build stage keeps devDependencies (vitest)
    profiles: ["test"]
    environment: { DATABASE_URL: postgres://postgres:dev@db:5432/app }   # same DB: every test uses fresh random users
    depends_on: { db: { condition: service_healthy } }
    command: npm test
```
No `.env` file is needed. All defaults live here.

## 3. Dockerfile
Multi-stage, runs as the non-root `node` user, `EXPOSE 8080`. Build context is the repo root, so the COPY lines are explicit:
```dockerfile
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY tsconfig.json ./
RUN npm ci
COPY api/ ./api/
COPY tests/ ./tests/
RUN npx tsc
FROM node:22-alpine AS runtime
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY api/migrations ./api/migrations
USER node
EXPOSE 8080
# CMD: the server entry point, set by job 1 (the scaffold maker)
```
1. Stage **`build`** (name is fixed, the `test` service targets it): `npm ci` with the committed lockfile, all dependencies, `tsc`.
2. Final runtime stage: `npm ci --omit=dev`, copy `dist/` from `build`, plus `api/migrations/` (the server runs migrations at start).

Healthcheck uses `node` (always in the image), not `wget`.

**Proven (`ran`, 01/12, event machine):** a probe built from this exact recipe passed a clean-folder `docker compose up --build --wait` in 34 s with an empty build cache; `api` and `db` healthy, `/health` 200, container user `node`, DB port not published, `docker compose run --rm test` green on DB `app`.

`tsconfig.json` **must** set `"rootDir": "api/src"` next to `"outDir": "dist"`: current TypeScript fails the build with TS5011 without it.

If `up` fails with `port is already allocated`, another stack holds 8080: `docker compose -p <other> down` or use `API_PORT`.

## 4. App start
0. JWT secret: `process.env.JWT_SECRET || randomBytes(32).toString('hex')` (`node:crypto`). Never a fixed string in code or compose. Cost: a restart invalidates old tokens, fine for one instance. (Run-1: a committed default let anyone sign tokens.)
1. Run migrations under a Postgres advisory lock.
2. Listen on `0.0.0.0:8080`.
3. `GET /health` → runs `SELECT 1` → 200 `{ "status": "ok" }`.

## 5. Every route
auth → validate → ownership inside the query → transaction with invariant → one error shape.
- Custom error handler and not-found handler: always `{ "error": { "code", "message" } }`. Never Fastify's default shape.
- **Body limit and timeouts have one source: `docs/CAPACITY.md` §3** (the planner derives them from §2 at step 1b). This file only points there. **Fallback numbers** when CAPACITY is missing or wrong: body **10 KB** (above → 413), `requestTimeout` **30 s** (> pool wait 5 s + statement 5 s, so the app answers 503 before Node cuts the socket), `headersTimeout` **15 s**. (Run-2: the judge had to re-pick at G1 because this file said 1 MB / 10 s against CAPACITY.)
- `maxParamLength: 65536` + a `FST_ERR_MAX_PARAM_LENGTH` handler (404). 65536 is above Node's header limit (≈ 16 KB; above it Node answers 431 before Fastify), so every id Fastify receives reaches the route's auth hook: no token → 401, token → 404, for any length. Run-2 showed raising the number a bit is not enough: 8000 passed, a 9000-char id still gave 404 before 401. **Do not** add global auth for every path: the contract says unknown route → 404.
- Oversize declared body: bounded drain + stall timer, then 413 (§5b). Oversize chunked body: drain the rest, then 413 (§5b), so the client reads the 413 instead of a reset.
- pg errors: `22021` (NUL byte `\u0000`) / `22P02` → 400 `validation_error`; `23505` → 409 `conflict`; pool exhausted, repeated deadlock, lock/statement timeout, DB connection lost → **503 `service_unavailable`** (§5b), **except a normal conflict between requests** (two bookings for one slot, two buyers for the last item): that is a 409 or a retried write, never a 5xx (`cards/C3-state-time.md`). Never 500 for these.
- 500 → `{ "error": { "code": "internal", "message": "Internal error" } }`; the stack trace goes to the log only.
- Pool 20, connection wait 5 s → 503; `statement_timeout` 5 s; `lock_timeout` 4 s.
- No default secret in the repo; empty `JWT_SECRET` → random (§4).

## 5b. Code for the maker to copy (verbatim from the run-2 build, commit `b62fdae`; that build was green: maker 106/106, breaker 325 pass + 1 skipped (load test, run separately 1/1), `ran`)

This is a recipe, not a file shipped in the harness. The scaffold maker (job 1) copies it into `api/src/` and adapts it to the day's CONTRACT (drop any spec route imports, rename things in OpenAPI; id type and path prefix from the CONTRACT), and **rewrites the error body in `errors.ts` / the reply helper to the CONTRACT's error shape** (the code below uses `{ error: { code, message } }`; spec B, for example, wants `{ "error": "..." }`). Numbers come from `docs/CAPACITY.md` §3; the numbers in `config.ts` below are the fallbacks. **Do not shorten when copying:** an earlier shortened version lost the `stalled` branch, `drainRest` and many DB error codes.

**Node limit (`ran`):** a path longer than Node's header limit (≈ 16 KB) gets **431** from Node before it reaches Fastify, so with `maxParamLength: 65536` the `FST_ERR_MAX_PARAM_LENGTH` handler never runs; it keeps 404 as in run-2. Long-id tests go up to **15000** chars; above the header limit 431 is information, not a failure (run-2: id 100000 → 431).

**Register swagger before every route**, `/health` included, so OpenAPI lists every path (run-2 registered `/health` before swagger and OpenAPI missed it).

**`config.ts`**
```ts
import { randomBytes } from 'node:crypto';

export const config = {
  port: Number(process.env.PORT || 8080),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres:dev@localhost:5432/app',
  // Empty secret: random per start. Never a fixed default.
  jwtSecret: process.env.JWT_SECRET || randomBytes(32).toString('hex'),
  bodyLimit: 10240,
  maxParamLength: 65536,
  drainLimit: 64 * 1024 * 1024,
  requestTimeout: 30000,
  headersTimeout: 15000,
  connectionsCheckingInterval: 1000,
  drainStallMs: 5000,
  poolMax: 20,
  poolWaitMs: 5000,
  lockTimeoutMs: 4000,
  statementTimeoutMs: 5000,
};
```

**`app.ts` (body of `buildApp`, up to the not-found handler)**
```ts
  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' || process.env.VITEST ? false : true,
    bodyLimit: config.bodyLimit,
    requestTimeout: config.requestTimeout,
    connectionTimeout: config.requestTimeout,
    http: { headersTimeout: config.headersTimeout, connectionsCheckingInterval: config.connectionsCheckingInterval },
    maxParamLength: config.maxParamLength,
    frameworkErrors: (err, _req, reply: any) => {
      const tooLong = (err as { code?: string }).code === 'FST_ERR_MAX_PARAM_LENGTH';
      reply.status(tooLong ? 404 : 400).send({
        error: { code: tooLong ? 'not_found' : 'validation_error', message: tooLong ? 'Not found' : 'Bad request' },
      });
    },
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, allErrors: false } },
  });

  // Oversize declared body: consume it (bounded) before answering, so the client
  // finishes sending and reliably reads the 413 instead of a reset socket.
  app.addHook('onRequest', async (req, reply) => {
    const len = Number(req.headers['content-length']);
    if (!Number.isFinite(len) || len <= config.bodyLimit) return;
    if (len <= config.drainLimit) {
      let stalled = false;
      await new Promise<void>((resolve) => {
        let timer: NodeJS.Timeout;
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => { stalled = true; resolve(); }, config.drainStallMs);
        };
        const done = () => { clearTimeout(timer); resolve(); };
        req.raw.on('data', arm);
        req.raw.on('end', done);
        req.raw.on('error', done);
        req.raw.on('close', done);
        arm();
        req.raw.resume();
      });
      if (stalled) {
        reply.header('connection', 'close');
        reply.raw.once('finish', () => req.raw.destroy());
        return reply.status(413).send({ error: { code: 'validation_error', message: 'Body too large' } });
      }
    }
    reply.header('connection', 'close');
    return reply.status(413).send({ error: { code: 'validation_error', message: 'Body too large' } });
  });

  // Chunked oversize bodies have no Content-Length, so the hook above cannot see
  // them. Fastify rejects at bodyLimit; drain the rest (bounded) before replying 413
  // so the client reads it instead of a reset.
  const drainRest = (raw: import('node:http').IncomingMessage) =>
    new Promise<void>((resolve) => {
      if (raw.complete || raw.destroyed) return resolve();
      let seen = 0;
      let timer: NodeJS.Timeout;
      const done = () => { clearTimeout(timer); resolve(); };
      const arm = () => { clearTimeout(timer); timer = setTimeout(done, config.drainStallMs); };
      raw.on('data', (d: Buffer) => { seen += d.length; if (seen > config.drainLimit) done(); else arm(); });
      raw.on('end', done);
      raw.on('error', done);
      raw.on('close', done);
      arm();
      raw.resume();
    });

  app.setErrorHandler(async (err, req, reply) => {
    const m = mapError(err);
    if (m.status === 413 && !req.raw.complete) {
      reply.header('connection', 'close');
      await drainRest(req.raw);
    }
    if (m.status === 500) req.log.error({ err }, 'unhandled error');
    reply.status(m.status).send({ error: { code: m.code, message: m.message } });
  });
  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
  });
```

**`errors.ts`**
```ts
export class AppError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}
export const notFound = (m = 'Not found') => new AppError(404, 'not_found', m);
export const validation = (m = 'Invalid request') => new AppError(400, 'validation_error', m);
export const unauthorized = (m = 'Unauthorized') => new AppError(401, 'unauthorized', m);
export const conflict = (m = 'Conflict') => new AppError(409, 'conflict', m);
export const unavailable = (m = 'Service unavailable') => new AppError(503, 'service_unavailable', m);

/** Map any thrown value to { status, code, message }. */
export function mapError(err: any): { status: number; code: string; message: string } {
  if (err instanceof AppError) return { status: err.statusCode, code: err.code, message: err.message };
  const c = err?.code as string | undefined;
  if (c === '23505') return { status: 409, code: 'conflict', message: 'Conflict' };
  if (c === '22021' || c === '22P02') return { status: 400, code: 'validation_error', message: 'Invalid request' };
  if (c === '40P01' || c === '55P03' || c === '57014' || c === 'POOL_TIMEOUT')
    return { status: 503, code: 'service_unavailable', message: 'Service unavailable' };
  if (/timeout exceeded when trying to connect/i.test(String(err?.message))) return { status: 503, code: 'service_unavailable', message: 'Service unavailable' };
  if (c === '57P01' || c === '57P02' || c === '57P03' || c === 'ECONNREFUSED' || c === 'ENOTFOUND' || c === 'ECONNRESET' || c === 'ETIMEDOUT' || c === 'EAI_AGAIN' || c === 'EHOSTUNREACH')
    return { status: 503, code: 'service_unavailable', message: 'Service unavailable' };
  if (Array.isArray(err?.errors) && err.errors.some((x: any) => /^(ECONN|ENOTFOUND|ETIMEDOUT|EHOST)/.test(String(x?.code))))
    return { status: 503, code: 'service_unavailable', message: 'Service unavailable' };
  if (/connection terminated|connection ended unexpectedly/i.test(String(err?.message))) return { status: 503, code: 'service_unavailable', message: 'Service unavailable' };
  if (typeof c === 'string' && c.startsWith('08')) return { status: 503, code: 'service_unavailable', message: 'Service unavailable' };
  if (c === 'FST_ERR_CTP_BODY_TOO_LARGE') return { status: 413, code: 'validation_error', message: 'Body too large' };
  if (c === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') return { status: 415, code: 'validation_error', message: 'Unsupported media type' };
  if (err?.validation || c === 'FST_ERR_CTP_INVALID_CONTENT_LENGTH' || c === 'FST_ERR_CTP_EMPTY_JSON_BODY' || c === 'FST_ERR_CTP_INVALID_JSON_BODY' || c === 'FST_ERR_VALIDATION' || err?.statusCode === 400)
    return { status: 400, code: 'validation_error', message: 'Invalid request' };
  if (err?.statusCode === 404) return { status: 404, code: 'not_found', message: 'Not found' };
  return { status: 500, code: 'internal', message: 'Internal error' };
}
```

**`db.ts` (`withTx`)**: `pool.connect()` failure → `unavailable()` (503). Inside the transaction: `SET LOCAL statement_timeout` and `lock_timeout` from config; deadlock `40P01` retried up to 3 times before it is thrown. **For contended inserts** (overlap checks, last-item buys), the write path catches `40P01`, `55P03` and `57014` caused by a normal conflict and answers 409 or retries with jitter; it never lets them become a 503 (run-4a: 50 partly overlapping bookings gave intermittent 503s). A per-resource lock is optional and only with a guard proof. BIGINT is parsed to a JS number, so **money inputs must be capped at ≤ 2^53−1** and balance additions checked for overflow in SQL or with BigInt (`SECURITY.md` Input).

**Auth (card C1 token / roles only):** `@fastify/jwt` HS256, `algorithms: ['HS256']` on verify, **`onRequest: app.authenticate`** on every route that needs auth. Never `preHandler`: Fastify parses the body and validates the schema **before** `preHandler`, so a request with no token and a bad body would get 400/415 instead of 401 (found by the run-3 architect via Muse; run-3 used `onRequest` and the long-id / unknown-route cases passed). No `sub` → 401.

## 6. Repo files
- `.gitignore` (`node_modules`, `.env`, `dist`, `.claude/settings.local.json`, `run*/`, `brain/`, `.claude/worktrees/`, `*.key`; never ignore `work/` or `work/logs/`). **It already ships in the harness**: `/start` commits the harness right after `git init`, before job 1, so creating it in job 1 is too late. Check it is there; do not recreate it.
- `.dockerignore` **already ships in the harness** (`.env`, `node_modules`, `.git`, `work/logs`, `chat-logs`): check it is there, do not overwrite it. `LICENSE` (MIT).
