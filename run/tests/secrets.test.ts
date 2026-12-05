import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import argon2 from 'argon2';
import { startServer, request, register, login, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { hashPassword } from '../api/src/auth/password.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});

describe('I17 secrets', () => {
  it('argon2 native build works and hashes are argon2id with the capacity parameters', async () => {
    const h = await hashPassword('pw-1234567890');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await argon2.verify(h, 'pw-1234567890')).toBe(true);
    expect(await argon2.verify(h, 'other')).toBe(false);
  });
  it('no response carries the password, its hash or a stored token hash', async () => {
    const { email, password, token, res } = await register(srv.baseUrl);
    const l = await login(srv.baseUrl, email, password);
    const me = await request(srv.baseUrl, 'GET', '/api/me', { token });
    const { rows } = await pool.query(`SELECT password_hash FROM users WHERE email_lc = $1`, [email]);
    const { rows: s } = await pool.query(`SELECT token_hash FROM sessions`);
    for (const text of [res.text, l.res.text, me.text]) {
      expect(text).not.toContain(password);
      expect(text).not.toContain(rows[0].password_hash);
      expect(text).not.toContain('password');
      for (const x of s) expect(text).not.toContain(x.token_hash);
    }
  });
  it('the stored password is a hash, not the password', async () => {
    const { email, password } = await register(srv.baseUrl);
    const { rows } = await pool.query(`SELECT password_hash FROM users WHERE email_lc = $1`, [email]);
    expect(rows[0].password_hash).not.toContain(password);
    expect(rows[0].password_hash.startsWith('$argon2id$')).toBe(true);
  });
  it('error bodies never echo the submitted password', async () => {
    const r = await request(srv.baseUrl, 'POST', '/api/auth/login', { body: { email: 'x@y.zz', password: 'SuperSecretValue123' } });
    expect(r.text).not.toContain('SuperSecretValue123');
  });
});
