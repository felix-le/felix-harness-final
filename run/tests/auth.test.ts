import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServer, request, register, login, uniqueEmail, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { setLimiterClock, resetLimiter } from '../api/src/auth/limiter.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
afterEach(() => {
  setLimiterClock(null);
  resetLimiter();
});

const post = (path: string, body?: unknown, token?: string) => request(srv.baseUrl, 'POST', path, { body, token });
const isErr = (r: { status: number; body: any }, status: number, code: string) => {
  expect(r.status).toBe(status);
  expect(r.body.error.code).toBe(code);
  expect(typeof r.body.error.message).toBe('string');
};
const bad = async (email: string, n: number) => {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await post('/api/auth/login', { email, password: 'wrong-password-1' }));
  return out;
};

describe('register', () => {
  it('201 with user and token; user has exactly id, email, name, created_at', async () => {
    const { res } = await register(srv.baseUrl, { name: 'Ann' });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.user).sort()).toEqual(['created_at', 'email', 'id', 'name']);
    expect(res.body.user.id).toMatch(/^usr_[A-Za-z0-9_-]{22}$/);
    expect(res.body.user.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(res.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
  it('duplicate email, case-insensitive, is 409 email_taken', async () => {
    const email = uniqueEmail('Dup');
    expect((await register(srv.baseUrl, { email })).res.status).toBe(201);
    isErr((await register(srv.baseUrl, { email: email.toUpperCase() })).res, 409, 'email_taken');
  });
  it('parallel duplicate registers: one 201, rest 409', async () => {
    const email = uniqueEmail('par');
    const rs = await Promise.all(Array.from({ length: 6 }, () => register(srv.baseUrl, { email })));
    expect(rs.filter((r) => r.res.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.res.status === 409)).toHaveLength(5);
  });
  it.each([
    ['no body', undefined],
    ['bad email', { email: 'nope', password: 'longenough1', name: 'x' }],
    ['email too long', { email: `${'a'.repeat(250)}@x.io`, password: 'longenough1', name: 'x' }],
    ['short password', { email: 'a@b.co', password: '123456789', name: 'x' }],
    ['long password', { email: 'a@b.co', password: 'p'.repeat(1025), name: 'x' }],
    ['empty name', { email: 'a@b.co', password: 'longenough1', name: '' }],
    ['name too long', { email: 'a@b.co', password: 'longenough1', name: 'n'.repeat(201) }],
    ['wrong types', { email: 1, password: ['x'], name: {} }],
    ['NUL byte', { email: 'a@b.co', password: 'longenough1', name: 'a\u0000b' }],
  ])('400 validation_error: %s', async (_n, body) => {
    isErr(await post('/api/auth/register', body), 400, 'validation_error');
  });
  it('boundary lengths are accepted (password 10 and 1024, name 1 and 200)', async () => {
    expect((await register(srv.baseUrl, { password: 'p'.repeat(10), name: 'n' })).res.status).toBe(201);
    expect((await register(srv.baseUrl, { password: 'p'.repeat(1024), name: 'n'.repeat(200) })).res.status).toBe(201);
  });
  it('mass assignment: extra fields are ignored and not stored', async () => {
    const email = uniqueEmail('mass');
    const r = await post('/api/auth/register', { email, password: 'longenough1', name: 'M', id: 'usr_evil', role: 'owner', created_at: '2000-01-01T00:00:00.000Z' });
    expect(r.status).toBe(201);
    expect(r.body.user.id).not.toBe('usr_evil');
    expect(r.body.user.created_at).not.toBe('2000-01-01T00:00:00.000Z');
  });
  it('public route ignores a garbage Authorization header', async () => {
    const r = await request(srv.baseUrl, 'POST', '/api/auth/register', {
      headers: { authorization: 'Bearer junk' },
      body: { email: uniqueEmail(), password: 'longenough1', name: 'a' },
    });
    expect(r.status).toBe(201);
  });
});

describe('login', () => {
  it('200 with user and a working token, case-insensitive email', async () => {
    const { email, password, user } = await register(srv.baseUrl);
    const r = await post('/api/auth/login', { email: email.toUpperCase(), password });
    expect(r.status).toBe(200);
    expect(r.body.user).toEqual(user);
    const me = await request(srv.baseUrl, 'GET', '/api/me', { token: r.body.token });
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(user.id);
  });
  it('each login issues a distinct token', async () => {
    const { email, password } = await register(srv.baseUrl);
    const a = await login(srv.baseUrl, email, password);
    const b = await login(srv.baseUrl, email, password);
    expect(a.token).not.toBe(b.token);
  });
  it('wrong password and unknown email give identical 401 bodies', async () => {
    const { email } = await register(srv.baseUrl);
    const a = await post('/api/auth/login', { email, password: 'wrong-password-1' });
    const b = await post('/api/auth/login', { email: uniqueEmail('ghost'), password: 'wrong-password-1' });
    isErr(a, 401, 'unauthenticated');
    expect(b.status).toBe(401);
    expect(b.text).toBe(a.text);
  });
  it.each([
    ['no body', undefined],
    ['missing password', { email: 'a@b.co' }],
    ['non-string email', { email: 5, password: 'x' }],
    ['password too long', { email: 'a@b.co', password: 'p'.repeat(1025) }],
    ['NUL byte', { email: 'a@b.co', password: 'a\u0000' }],
  ])('400 validation_error: %s', async (_n, body) => {
    isErr(await post('/api/auth/login', body), 400, 'validation_error');
  });
  it('malformed JSON is 400', async () => {
    isErr(await request(srv.baseUrl, 'POST', '/api/auth/login', { body: '{"email":' }), 400, 'validation_error');
  });
});

describe('login limiter (R27)', () => {
  it('10 failures are 401, the 11th is 429 even with the right password', async () => {
    const { email, password } = await register(srv.baseUrl);
    const rs = await bad(email, 10);
    expect(rs.map((r) => r.status)).toEqual(Array(10).fill(401));
    isErr(await post('/api/auth/login', { email, password }), 429, 'rate_limited');
  });
  it('X63 limiter bucket is the lowercased email', async () => {
    const a = await register(srv.baseUrl, { email: uniqueEmail('Mix') });
    const b = await register(srv.baseUrl);
    await bad(a.email.toUpperCase(), 10);
    isErr(await post('/api/auth/login', { email: a.email.toLowerCase(), password: a.password }), 429, 'rate_limited');
    expect((await post('/api/auth/login', { email: b.email, password: b.password })).status).toBe(200);
  });
  it('X64 parallel failures decide atomically, successes not limited', async () => {
    const { email, password } = await register(srv.baseUrl);
    const rs = await Promise.all(Array.from({ length: 16 }, () => post('/api/auth/login', { email, password: 'wrong-password-1' })));
    expect(rs.filter((r) => r.status === 401)).toHaveLength(10);
    expect(rs.filter((r) => r.status === 429)).toHaveLength(6);
    const other = await register(srv.baseUrl);
    const ok = await Promise.all(Array.from({ length: 14 }, () => post('/api/auth/login', { email: other.email, password: other.password })));
    expect(ok.every((r) => r.status === 200)).toBe(true);
    isErr(await post('/api/auth/login', { email, password }), 429, 'rate_limited');
  });
  it('successes between failures do not count', async () => {
    const { email, password } = await register(srv.baseUrl);
    await bad(email, 9);
    for (let i = 0; i < 12; i++) expect((await post('/api/auth/login', { email, password })).status).toBe(200);
    expect((await bad(email, 1))[0].status).toBe(401);
  });
  it('X65 block lifts when the window passes', async () => {
    const { email, password } = await register(srv.baseUrl);
    let t = 1_000_000;
    setLimiterClock(() => t);
    await bad(email, 10);
    isErr(await post('/api/auth/login', { email, password }), 429, 'rate_limited');
    t += 59_000;
    isErr(await post('/api/auth/login', { email, password }), 429, 'rate_limited');
    t += 1_001;
    expect((await post('/api/auth/login', { email, password })).status).toBe(200);
  });
  it('429 replies add no timestamp (block ends 60 s after the last real failure)', async () => {
    const { email, password } = await register(srv.baseUrl);
    let t = 5_000_000;
    setLimiterClock(() => t);
    await bad(email, 10);
    for (let i = 0; i < 5; i++) {
      t += 10_000;
      expect((await post('/api/auth/login', { email, password })).status).toBe(429);
    }
    t += 10_001; // 60.001 s after the failures
    expect((await post('/api/auth/login', { email, password })).status).toBe(200);
  });
  it('X66 unknown emails are limited without enumeration', async () => {
    const email = uniqueEmail('nobody');
    const known = await register(srv.baseUrl);
    const rs = await bad(email, 10);
    expect(rs.every((r) => r.status === 401)).toBe(true);
    const r11 = await post('/api/auth/login', { email, password: 'wrong-password-1' });
    isErr(r11, 429, 'rate_limited');
    await bad(known.email, 10);
    const k11 = await post('/api/auth/login', { email: known.email, password: 'wrong-password-1' });
    expect(k11.text).toBe(r11.text);
    expect(rs[0].text).toBe((await post('/api/auth/login', { email: uniqueEmail('n2'), password: 'wrong-password-1' })).text);
  });
  it('validation errors (400) are not counted as failures', async () => {
    const { email, password } = await register(srv.baseUrl);
    for (let i = 0; i < 12; i++) expect((await post('/api/auth/login', { email })).status).toBe(400);
    expect((await post('/api/auth/login', { email, password })).status).toBe(200);
  });
});

describe('tokens, logout, me', () => {
  const me = (token?: string, headers?: Record<string, string>) => request(srv.baseUrl, 'GET', '/api/me', { token, headers });
  it('GET /api/me returns {user}', async () => {
    const { token, user } = await register(srv.baseUrl);
    const r = await me(token);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ user });
  });
  it.each([
    ['none', undefined],
    ['garbage', 'abc'],
    ['empty', ''],
    ['jwt alg none', 'eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.'],
    ['long', 'a'.repeat(65000)],
    ['unknown well-formed', 'A'.repeat(43)],
  ])('X14 token %s -> 401', async (_n, tok) => {
    isErr(await me(undefined, tok === undefined ? {} : { authorization: `Bearer ${tok}` }), 401, 'unauthenticated');
  });
  it('wrong scheme and extra parts -> 401', async () => {
    const { token } = await register(srv.baseUrl);
    isErr(await me(undefined, { authorization: `Basic ${token}` }), 401, 'unauthenticated');
    isErr(await me(undefined, { authorization: token! }), 401, 'unauthenticated');
    isErr(await me(undefined, { authorization: `Bearer ${token} x` }), 401, 'unauthenticated');
  });
  it('logout is 204 and revokes only that token', async () => {
    const { email, password, token } = await register(srv.baseUrl);
    const second = (await login(srv.baseUrl, email, password)).token;
    const out = await post('/api/auth/logout', undefined, token);
    expect(out.status).toBe(204);
    expect(out.text).toBe('');
    isErr(await me(token), 401, 'unauthenticated');
    isErr(await post('/api/auth/logout', undefined, token), 401, 'unauthenticated');
    expect((await me(second)).status).toBe(200);
  });
  it('logout without a token is 401', async () => {
    isErr(await post('/api/auth/logout'), 401, 'unauthenticated');
  });
  it('I24: an expired session is 401; 24 h life at creation', async () => {
    const { token, user } = await register(srv.baseUrl);
    const { rows } = await pool.query(
      `SELECT extract(epoch FROM (expires_at - created_at)) AS life FROM sessions WHERE user_id = $1`, [user.id]);
    expect(Number(rows[0].life)).toBeGreaterThan(86399);
    expect(Number(rows[0].life)).toBeLessThan(86401);
    await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [user.id]);
    isErr(await me(token), 401, 'unauthenticated');
  });
  it('token is stored only as SHA-256', async () => {
    const { token, user } = await register(srv.baseUrl);
    const { rows } = await pool.query(`SELECT token_hash FROM sessions WHERE user_id = $1`, [user.id]);
    expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('401 comes before 413 on an authed route with a huge declared body', async () => {
    const r = await request(srv.baseUrl, 'POST', '/api/auth/logout', { body: Buffer.alloc(200000, 97), contentType: 'application/json' });
    expect(r.status).toBe(401);
  });
});
