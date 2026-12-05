import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import argon2 from 'argon2';
import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { startServer, request, type TestServer, type Res } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { config } from '../api/src/config.js';
import { migrate, withTx } from '../api/src/db.js';
import { AppError, mapError, notFound, unauthorized } from '../api/src/errors.js';
import { parseBody } from '../api/src/validate.js';
import { setAuthHook } from '../api/src/hooks.js';
import { newId } from '../api/src/ids.js';
import { runLoop } from '../api/src/jobs/loop.js';

const REPO_ROOT = resolve(process.env.REPO_ROOT ?? '..');
const LIMIT = 131072;
const echoSchema = Type.Object({ name: Type.String({ maxLength: 200 }) });
const bigBody = (bytes: number) => JSON.stringify({ name: 'a'.repeat(bytes - 11) }); // 11 = {"name":""} framing

let smallPool: pg.Pool;
let srv: TestServer;

function testRoutes(app: FastifyInstance) {
  app.get('/t/items/:id', { config: { auth: true } }, async () => {
    throw notFound();
  });
  app.post('/t/items/:id/echo', { config: { auth: true } }, async (req) => {
    if ((req.params as { id: string }).id !== 'known') throw notFound();
    return parseBody(req, echoSchema);
  });
  app.get('/t/boom', async () => {
    throw new Error('secret stack detail');
  });
  app.get('/t/pg/:code', async (req) => {
    throw Object.assign(new Error('pg'), { code: (req.params as { code: string }).code });
  });
  app.get('/t/pool', async () => withTx(async () => 1, smallPool));
}

function expectErr(res: Res, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(Object.keys(res.body)).toEqual(['error']);
  expect(res.body.error.code).toBe(code);
  expect(typeof res.body.error.message).toBe('string');
  expect(Object.keys(res.body.error).sort()).toEqual(['code', 'message']);
}

beforeAll(async () => {
  await setupDb();
  smallPool = new pg.Pool({ connectionString: config.databaseUrl, max: 1, connectionTimeoutMillis: 100 });
  setAuthHook(async (req) => {
    if (!req.headers.authorization) throw unauthorized();
  });
  srv = await startServer(testRoutes);
});

afterAll(async () => {
  setAuthHook(null);
  await srv.close();
  await smallPool.end();
  await closeDb();
});

describe('root docs exist', () => {
  it('README.md, HARNESS.md, DECISIONS.md are non-empty; README names the run commands', () => {
    for (const f of ['README.md', 'HARNESS.md', 'DECISIONS.md']) {
      expect(readFileSync(resolve(REPO_ROOT, f), 'utf8').trim().length, f).toBeGreaterThan(200);
    }
    const readme = readFileSync(resolve(REPO_ROOT, 'README.md'), 'utf8');
    expect(readme).toContain('docker compose up');
    expect(readme).toContain('Known limitations');
    expect(readme).toContain('docker compose run --build --rm test');
  });
  it('DECISIONS.md lists every decision row (A1..A40, N1..N20, D1..D50)', () => {
    const d = readFileSync(resolve(REPO_ROOT, 'DECISIONS.md'), 'utf8');
    for (let i = 1; i <= 40; i++) expect(d, `A${i}`).toMatch(new RegExp(`\\| A${i} \\|`));
    for (let i = 1; i <= 20; i++) expect(d, `N${i}`).toMatch(new RegExp(`\\| N${i} \\|`));
    for (let i = 1; i <= 50; i++) expect(d, `D${i}`).toMatch(new RegExp(`\\| D${i} \\|`));
  });
});

describe('compose env defaults', () => {
  it('run/docker-compose.yml carries the env defaults as ${VAR:-default}', () => {
    const c = readFileSync(resolve(REPO_ROOT, 'run/docker-compose.yml'), 'utf8');
    expect(c).toContain('${ORDER_HOLD_SECONDS:-600}');
    expect(c).toContain('${WEBHOOK_RETRY_BASE_SECONDS:-2}');
    expect(c).toContain('${WEBHOOK_ALLOWED_HOSTS:-}');
    expect(c).toContain('UV_THREADPOOL_SIZE: "4"');
    expect(c).toContain('WEBHOOK_ALLOWED_HOSTS: localhost,127.0.0.1');
  });
  it('root docker-compose.yml includes run/docker-compose.yml', () => {
    const c = readFileSync(resolve(REPO_ROOT, 'docker-compose.yml'), 'utf8');
    expect(c).toMatch(/include:/);
    expect(c).toContain('run/docker-compose.yml');
  });
  it('config reads the numeric env values as integers', () => {
    expect(Number.isInteger(config.orderHoldSeconds)).toBe(true);
    expect(Number.isInteger(config.webhookRetryBaseSeconds)).toBe(true);
    expect(config.bodyLimit).toBe(LIMIT);
  });
});

describe('health and headers', () => {
  it('GET /health and GET /api/health answer 200 {status:ok}', async () => {
    for (const p of ['/health', '/api/health']) {
      const r = await request(srv.baseUrl, 'GET', p);
      expect(r.status, p).toBe(200);
      expect(r.body).toEqual({ status: 'ok' });
    }
  });
  it('JSON answers carry nosniff and no-store; errors carry nosniff', async () => {
    const ok = await request(srv.baseUrl, 'GET', '/api/health');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['cache-control']).toBe('no-store');
    const nf = await request(srv.baseUrl, 'GET', '/api/nope');
    expect(nf.headers['x-content-type-options']).toBe('nosniff');
    expect(nf.headers['cache-control']).toBe('no-store');
  });
  it('HEAD on a GET route is 200', async () => {
    expect((await request(srv.baseUrl, 'HEAD', '/api/health')).status).toBe(200);
  });
  it('a 20,000-char header is accepted (maxHeaderSize 70,000)', async () => {
    const r = await request(srv.baseUrl, 'GET', '/api/health', { headers: { 'x-pad': 'a'.repeat(20000) } });
    expect(r.status).toBe(200);
  });
});

describe('404 and error shape', () => {
  it('unknown route, wrong method, trailing slash, OPTIONS: 404 not_found in the error shape', async () => {
    expectErr(await request(srv.baseUrl, 'GET', '/api/nope'), 404, 'not_found');
    expectErr(await request(srv.baseUrl, 'POST', '/api/health'), 404, 'not_found');
    expectErr(await request(srv.baseUrl, 'GET', '/api/health/'), 404, 'not_found');
    expectErr(await request(srv.baseUrl, 'OPTIONS', '/api/health'), 404, 'not_found');
  });
  it('unknown route without a token is 404, not 401 (no global auth)', async () => {
    expectErr(await request(srv.baseUrl, 'GET', '/api/nope/123'), 404, 'not_found');
  });
  it('unhandled error is 500 internal and leaks nothing', async () => {
    const r = await request(srv.baseUrl, 'GET', '/t/boom');
    expectErr(r, 500, 'internal');
    expect(r.text).not.toContain('secret stack detail');
  });
  it.each([
    ['22P02', 400, 'validation_error'],
    ['22021', 400, 'validation_error'],
    ['23505', 409, 'conflict'],
    ['40P01', 503, 'service_unavailable'],
    ['55P03', 503, 'service_unavailable'],
    ['57014', 503, 'service_unavailable'],
    ['57P01', 503, 'service_unavailable'],
    ['ECONNREFUSED', 503, 'service_unavailable'],
  ])('database error %s maps to %i %s', async (code, status, appCode) => {
    expectErr(await request(srv.baseUrl, 'GET', `/t/pg/${code}`), status, appCode);
  });
  it('pool exhausted is 503 service_unavailable over HTTP (N19)', async () => {
    const held = await smallPool.connect();
    try {
      expectErr(await request(srv.baseUrl, 'GET', '/t/pool'), 503, 'service_unavailable');
    } finally {
      held.release();
    }
    expect((await request(srv.baseUrl, 'GET', '/t/pool')).status).toBe(200);
  });
  it('mapError never returns 500 for a connection-lost error', () => {
    expect(mapError(new Error('Connection terminated unexpectedly')).status).toBe(503);
    expect(mapError(new Error('timeout exceeded when trying to connect')).status).toBe(503);
  });
});

describe('check order 401, 413, 404, 403, 400', () => {
  it('65,000-char id: no token 401, token 404 (X18)', async () => {
    const id = 'a'.repeat(65000);
    expectErr(await request(srv.baseUrl, 'GET', `/t/items/${id}`), 401, 'unauthenticated');
    expectErr(await request(srv.baseUrl, 'GET', `/t/items/${id}`, { token: 't' }), 404, 'not_found');
  });
  it('15,000-char id behaves the same', async () => {
    const id = 'b'.repeat(15000);
    expectErr(await request(srv.baseUrl, 'GET', `/t/items/${id}`), 401, 'unauthenticated');
    expectErr(await request(srv.baseUrl, 'GET', `/t/items/${id}`, { token: 't' }), 404, 'not_found');
  });
  it('bad percent-encoding in an id is 404', async () => {
    expectErr(await request(srv.baseUrl, 'GET', '/t/items/%E0%A4%A', { token: 't' }), 404, 'not_found');
  });
  it('no token + malformed body is 401', async () => {
    expectErr(await request(srv.baseUrl, 'POST', '/t/items/known/echo', { body: '{' }), 401, 'unauthenticated');
  });
  it('no token + oversize body is 401 before 413', async () => {
    expectErr(await request(srv.baseUrl, 'POST', '/t/items/known/echo', { body: bigBody(LIMIT + 1) }), 401, 'unauthenticated');
  });
  it('unknown resource + malformed body is 404 before 400', async () => {
    expectErr(await request(srv.baseUrl, 'POST', '/t/items/other/echo', { token: 't', body: '{' }), 404, 'not_found');
  });
  it('known resource + malformed body is 400', async () => {
    expectErr(await request(srv.baseUrl, 'POST', '/t/items/known/echo', { token: 't', body: '{' }), 400, 'validation_error');
  });
});

describe('body handling', () => {
  const post = (body: unknown, extra: { contentType?: string; chunks?: Buffer[] } = {}) =>
    request(srv.baseUrl, 'POST', '/t/items/known/echo', { token: 't', body, ...extra });

  it('deep nested JSON on a parseBody route returns 400', async () => {
    for (const n of [5000, 30000]) {
      const deep = '['.repeat(n) + ']'.repeat(n);
      expectErr(await post(`{"name":"ok","extra":${deep}}`), 400, 'validation_error');
      expectErr(await post(deep), 400, 'validation_error');
    }
  });

  it('valid body is echoed and unknown fields are dropped', async () => {
    const r = await post({ name: 'ok', extra: 1 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ name: 'ok' });
  });
  it('body of exactly 128 KiB passes the size gate (then fails validation, 400)', async () => {
    expectErr(await post(bigBody(LIMIT)), 400, 'validation_error');
  });
  it('body of 128 KiB + 1 is 413 payload_too_large', async () => {
    expectErr(await post(bigBody(LIMIT + 1)), 413, 'payload_too_large');
  });
  it('a 5 MB body is 413 and the client reads the answer', async () => {
    expectErr(await post(Buffer.alloc(5 * 1024 * 1024, 97)), 413, 'payload_too_large');
  });
  it('chunked oversize body is 413', async () => {
    const chunk = Buffer.alloc(64 * 1024, 97);
    expectErr(await post(undefined, { chunks: [chunk, chunk, chunk] }), 413, 'payload_too_large');
  });
  it('malformed JSON, empty body, wrong content-type, no body: 400', async () => {
    expectErr(await post('{'), 400, 'validation_error');
    expectErr(await post(''), 400, 'validation_error');
    expectErr(await post('name=a', { contentType: 'application/x-www-form-urlencoded' }), 400, 'validation_error');
    expectErr(await post('{"name":"a"}', { contentType: 'text/plain' }), 400, 'validation_error');
    expectErr(await request(srv.baseUrl, 'POST', '/t/items/known/echo', { token: 't' }), 400, 'validation_error');
  });
  it('wrong types and shapes are 400, never coerced', async () => {
    expectErr(await post({ name: 123 }), 400, 'validation_error');
    expectErr(await post({ name: null }), 400, 'validation_error');
    expectErr(await post([]), 400, 'validation_error');
    expectErr(await post('"just a string"'), 400, 'validation_error');
    expectErr(await post({}), 400, 'validation_error');
  });
  it('NUL byte in a string is 400', async () => {
    expectErr(await post('{"name":"a\\u0000b"}'), 400, 'validation_error');
  });
  it('huge strings are 400 (A38)', async () => {
    expectErr(await post({ name: 'a'.repeat(100000) }), 400, 'validation_error');
  });
});

describe('migrations and secrets', () => {
  it('000_base.sql is recorded and the cursor secret row exists', async () => {
    const m = await pool.query(`SELECT name FROM schema_migrations WHERE name = '000_base.sql'`);
    expect(m.rowCount).toBe(1);
    const s = await pool.query(`SELECT length(cursor_secret) AS n FROM app_secrets`);
    expect(s.rowCount).toBe(1);
    expect(Number(s.rows[0].n)).toBeGreaterThanOrEqual(32);
  });
  it('migrate() is idempotent and safe to run concurrently (advisory lock)', async () => {
    await Promise.all([migrate(), migrate(), migrate()]);
    const m = await pool.query(`SELECT count(*)::int AS n FROM schema_migrations WHERE name = '000_base.sql'`);
    expect(m.rows[0].n).toBe(1);
  });
  it('the database is reachable only through DATABASE_URL and answers SELECT 1', async () => {
    expect((await pool.query('SELECT 1 AS one')).rows[0].one).toBe(1);
  });
});

describe('withTx', () => {
  it('a forced 40P01 is retried, then succeeds', async () => {
    let calls = 0;
    const out = await withTx(async () => {
      calls++;
      if (calls < 3) throw Object.assign(new Error('deadlock'), { code: '40P01' });
      return 'done';
    });
    expect(out).toBe('done');
    expect(calls).toBe(3);
  });
  it('40001 is retried too', async () => {
    let calls = 0;
    await withTx(async () => {
      calls++;
      if (calls < 2) throw Object.assign(new Error('serialization'), { code: '40001' });
    });
    expect(calls).toBe(2);
  });
  it('a persistent 40P01 stops after 3 retries (4 calls) and answers 503, never 500', async () => {
    let calls = 0;
    const err = await withTx(async () => {
      calls++;
      throw Object.assign(new Error('deadlock'), { code: '40P01' });
    }).catch((e) => e);
    expect(calls).toBe(4);
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(503);
    expect(err.code).toBe('service_unavailable');
  });
  it('another error is not retried and rolls back', async () => {
    let calls = 0;
    await pool.query('CREATE TABLE IF NOT EXISTS zz_tx_probe (n int)');
    const err = await withTx(async (tx) => {
      calls++;
      await tx.query('INSERT INTO zz_tx_probe VALUES (1)');
      throw new Error('boom');
    }).catch((e) => e);
    expect(calls).toBe(1);
    expect(err.message).toBe('boom');
    const n = await pool.query('SELECT count(*)::int AS n FROM zz_tx_probe');
    await pool.query('DROP TABLE zz_tx_probe');
    expect(n.rows[0].n).toBe(0);
  });
  it('a pool that cannot hand out a connection answers 503 (N19)', async () => {
    const held = await smallPool.connect();
    try {
      const err = await withTx(async () => 1, smallPool).catch((e) => e);
      expect(err).toBeInstanceOf(AppError);
      expect(err.statusCode).toBe(503);
    } finally {
      held.release();
    }
  });
});

describe('ids', () => {
  it('newId gives <prefix>_<22 base64url chars>, unique', () => {
    const a = newId('usr');
    expect(a).toMatch(/^usr_[A-Za-z0-9_-]{22}$/);
    expect(new Set(Array.from({ length: 500 }, () => newId('org'))).size).toBe(500);
  });
});

describe('background loop runner', () => {
  it('a throwing fn is called again; stop() halts it', async () => {
    let calls = 0;
    const logged: unknown[] = [];
    const loop = runLoop(
      'probe',
      async () => {
        calls++;
        if (calls < 3) throw new Error('fail');
      },
      5,
      { error: (...a: unknown[]) => void logged.push(a) },
    );
    const deadline = Date.now() + 3000;
    while (calls < 4 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    loop.stop();
    expect(calls).toBeGreaterThanOrEqual(4);
    expect(logged.length).toBe(2);
    const n = calls;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(n);
  });
});

describe('argon2 native build (M15)', () => {
  it('hashes and verifies with the configured parameters', async () => {
    const h = await argon2.hash('pw-1234567890', { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await argon2.verify(h, 'pw-1234567890')).toBe(true);
    expect(await argon2.verify(h, 'other')).toBe(false);
  });
});

describe('deeply nested JSON (B1)', () => {
  it('deep nested JSON body returns 400 not 500', async () => {
    const s = await startServer();
    try {
      for (const depth of [5000, 30000]) {
        const r = await request(s.baseUrl, 'POST', '/api/auth/login', { body: '['.repeat(depth) + ']'.repeat(depth) });
        expect(r.status).toBe(400);
        expect(r.body?.error?.code).toBe('validation_error');
      }
      const h = await request(s.baseUrl, 'GET', '/api/health');
      expect(h.status).toBe(200);
    } finally {
      await s.close();
    }
  });
});
