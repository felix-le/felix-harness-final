# 08 — Stack and scaffold

> **Decision (30/11, kept 02/12):** the Dockerfile, compose file and server skeleton are **not shipped as runnable files**. They are md recipes (with code blocks in §4b for the maker to copy); the maker builds them at step 4. The Luma page allows preparing "test scaffolding", but app code is written on the day; the organizers were asked (02/12) whether code templates are allowed. Until they answer, keep the md form.

**In short:** one fixed stack for every spec, one narrow escape hatch, and scaffold code that never assumes a spec.

## 1. Stack (Q31–Q35)

| Part | Choice |
|---|---|
| API | Fastify (TypeScript) |
| DB | PostgreSQL 16, plain `pg` + SQL migrations (no ORM) |
| Validation | Fastify JSON Schema + TypeBox. **Type coercion off**: `coerceTypes: false` (W4) |
| Auth (only when card C1 is `token` / `roles`) | `argon2` + `@fastify/jwt` (HS256). This is the default way, not a contract: the spec defines behaviour only (cards/C1-identity.md) |
| Tests | Vitest. Breakers use Vitest + `fetch`. Load tests use `parallel()` (no `autocannon`, see below) |
| Logs | pino (Fastify's default) |

**Approved packages (Q120, approved 01/12):**

- Runtime: `fastify`, `@fastify/jwt`, `@fastify/swagger`, `@sinclair/typebox`, `pg`, `argon2`, `pino`.
- Dev: `vitest`, `typescript`, `tsx`, `@types/node`, `@types/pg`.
- **Migrations:** no library. A small script in the server skeleton reads `api/migrations/NNN_*.sql` in order, keeps a `schema_migrations` table and runs inside an advisory lock (Q36).
- **Load tests:** no `autocannon`. How to measure (including several processes for the spike): 10-load.md §0b.
- **OpenAPI:** `@fastify/swagger` generates it from the routes' TypeBox schemas; an npm script writes `docs/openapi.json`.

Anything outside the list follows 07-stop-rules.md.

**Fixed stack with one narrow escape hatch (Felix, 02/12):** Fastify + TypeScript + PostgreSQL + Vitest is the default for every spec. If the spec **requires** something beyond an HTTP JSON API (a static page, a websocket, a scheduled job), the planner may propose **one** extra piece with a time estimate (≤ 30'), its risk and a named fallback (e.g. answer 503 and record it in DECISIONS). The judge approves it at G1; otherwise it is not built.

**Assume nothing about the spec:** no spec routes in the scaffold code; ids are not assumed to be UUIDs (the id type comes from the CONTRACT); the path prefix (`/api` or none) comes from the CONTRACT; **the error body shape comes from the CONTRACT**.

## 2. Docker Compose

**Single source:** the harness file `.claude/skills/flow/SCAFFOLD.md` §2 (in the generated harness). This file does not copy the recipe, so two versions cannot drift apart (review 2A.3).

Key points:

- `db` does not publish port 5432 (Q110). `api` publishes `${API_PORT:-8080}:8080`, `restart: unless-stopped` (Q98).
- No `.env` is needed: every default lives in compose (Q154).
- The judges run tests with `docker compose run --rm test` (Q38).
- Images `node:22-alpine` and `postgres:16-alpine` are pulled before the event (Q37).

**Known recipe defects and their agreed fixes (01/12):**

1. **No `app_test` database.** The `test` service shares the `app` database; every test creates fresh random users and deletes nothing (05-verify.md §6).
2. **The runtime image may lack `vitest`.** The Dockerfile names its build stage `build` (with devDependencies); `test` uses `build: { context: ., target: build }`; `api` uses the final runtime stage.
3. **The healthcheck used `wget`, which may be missing.** Use `node`: `["CMD", "node", "-e", "fetch('http://localhost:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]`.

**Ran (01/12, event machine):** built from the recipe, `docker compose up --build --wait` from a clean folder with an empty cache: 34 s, api and db healthy, `/health` 200, container runs as user `node`, DB port closed, `docker compose run --rm test` green on `app`. Also: `package.json`, `package-lock.json` and `tsconfig.json` live at the repo root (not in `api/`); `tsconfig.json` needs `"rootDir": "api/src"` or newer TypeScript fails with TS5011.

**Framework defects the breakers caught (fixed in the recipe):**

4. **Default JWT secret in the repo**: anyone reading the repo could sign tokens. Compose uses `JWT_SECRET: ${JWT_SECRET:-}`; when empty, the code generates `randomBytes(32)` at start. Trade-off: a restart invalidates old tokens, fine for one instance.
5. **Fastify's default `maxParamLength` is 100:** a longer id gave 414 with an odd body, and 404 before the token check (wrong 401 → 404 order). Raising the limit modestly is not enough. **Agreed fix:** `maxParamLength: 65536`, above Node's header limit (≈ 16 KB, beyond which Node answers 431 before Fastify), so every id Fastify receives reaches the route's auth hook. **No** global auth: an unknown route stays 404.
6. **A NUL byte (`\u0000`) caused Postgres `22021` → 500.** The `errors.ts` recipe maps `22021` → 400 (or the schema rejects `\u0000` in every string).

Four more framework fixes are included in §4b (stalled body, oversize chunked body, pool wait 500 → 503, DB down 500 → 503). Framework-level fixes in the recipe save fix rounds on the day.

## 3. API start

1. Run migrations under an advisory lock, safe when several instances start (Q36).
2. Listen on `0.0.0.0:8080`.
3. `GET /health` runs `SELECT 1` against the DB (Q100).

## 4. The common frame of every route

auth (if C1 ≠ none) → validation → ownership (inside the query) → transaction with invariants → one JSON error shape.

- One error shape, **the CONTRACT's**. Handlers for general errors and for 404, so Fastify's default error body never leaks (W16, W17).
- **Body limit and timeouts have one source: `docs/CAPACITY.md` §3** (derived by the planner at step 1b). SCAFFOLD only points there. **Fallbacks** if CAPACITY is missing or wrong: body **10 KB** (over → 413), `requestTimeout` **30 s** (> pool wait 5 s + statement 5 s, so the app answers 503 before Node cuts the socket), `headersTimeout` 15 s.
- `maxParamLength: 65536` + a `FST_ERR_MAX_PARAM_LENGTH` handler (§2 defect 5).
- A declared body over the limit: bounded drain + stall timer, then 413 (§4b).
- pg `22021` / `22P02` → 400; `23505` → 409; pool exhausted, repeated deadlock, lock / statement timeout, DB connection lost → **503**, **except a normal conflict between requests** (two bookings for one slot, two buyers for the last item): that is a 409 or a retried write, never a 5xx (cards/C3-state-time.md).
- No default secret in the repo; an empty `JWT_SECRET` is generated at random (§2 defect 4).

## 4b. Code for the maker to copy

Recipe, green at generation; numbers from CAPACITY §3.

This is a recipe, not a file shipped in the harness. The scaffold maker (job 1) copies it into `api/src/` and adapts it to the day's CONTRACT: drop spec route imports, rename things in OpenAPI, and **rewrite the error body in `errors.ts` / the reply helper to the CONTRACT's shape** (the code below uses `{ error: { code, message } }`). Numbers come from `docs/CAPACITY.md` §3; the numbers in `config.ts` are fallbacks. **Do not shorten when copying:** an earlier shortened version lost the `stalled` branch, `drainRest` and several DB error codes.

**Node's limit:** a path longer than Node's header limit (≈ 16 KB) gets **431** from Node before Fastify, so with `maxParamLength: 65536` the `FST_ERR_MAX_PARAM_LENGTH` handler never runs; it keeps 404. Long-id tests go up to **15000** chars; above the header limit, 431 is information, not a failure.

**Register swagger before every route**, including `/health`, so OpenAPI lists them all.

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


**`db.ts` (`withTx`)**: `pool.connect()` failure → `unavailable()` (503). Inside the transaction: `SET LOCAL statement_timeout` and `lock_timeout` from config; a `40P01` deadlock is retried up to 3 times before throwing (a test proves the retry writes no duplicate rows: 05-verify.md §5b). **For contended inserts** (overlap checks, last-item buys), the write path catches `40P01`, `55P03` and `57014` caused by a normal conflict and answers 409 or retries with jitter; it never lets them become a 503 (cards/C3-state-time.md). **A stalled small body** closes after 30 s (`requestTimeout`), not 5 s; changing it first needs a 401-before-413 test, since it may swap the order of the drain hook and auth. BIGINT parses to a JS number, so **integer inputs (money, quantities, counters such as `click_count`) are capped at ≤ 2^53−1** and additions are overflow-checked in SQL or with BigInt (09-security.md §3).

**Auth (C1 `token` / `roles` only):** `@fastify/jwt` HS256, `algorithms: ['HS256']` on verify, **`onRequest: app.authenticate`** on every route that needs auth. A credential carried in a custom header (e.g. an API key) is the same C1 mode with header transport: the CONTRACT names the header, the check runs in `onRequest`, and the kit profile records it as `auth: "header"` (05-verify.md §5b). Never `preHandler`: Fastify parses the body and validates the schema **before** `preHandler`, so a request with no token and a bad body would get 400/415 instead of 401. No `sub` → 401.

## 5. Base files

- **Dockerfile:** multi-stage, runs as a non-root user, `npm ci` with the lockfile (Q153). Explicit COPY lines (build context is the repo root): `COPY package.json package-lock.json ./` + `COPY tsconfig.json ./` + `COPY api/ ./api/` + `COPY tests/ ./tests/` in the build stage; runtime copies `dist/` from `build` plus `api/migrations/`.
- **`.dockerignore`:** excludes `node_modules`, `.git` (Q152).
- **`.gitignore`:** `node_modules`, `.env`, `dist`. **Never** ignore `work/` or `work/logs/` (Q151). **Shipped in the harness** (F1): `/start` commits the harness right after `git init`, before job 1, so a `.gitignore` made in job 1 would be too late.
- **LICENSE:** MIT (Q158).
- **Root `vitest.config.ts` (J1 may create it):** `include: ['tests/**/*.test.ts']` — the maker suite collects only `tests/`, never `breaker-tests/` (B9). Never a bare `exclude:` — it drops Vitest's default excludes (node_modules, dist, …); if an exclude is ever needed, it must extend the defaults explicitly.

## 6. Repo layout on the day

```
api/ (src, migrations)   tests/   breaker-tests/   docs/   work/   chat-logs/
docker-compose.yml   Dockerfile   package.json   package-lock.json   tsconfig.json   README.md   CLAUDE.md   .claude/
```
