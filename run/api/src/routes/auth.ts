import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import { pool, withTx } from '../db.js';
import { AppError, unauthorized } from '../errors.js';
import { getAuthHook, setAuthHook } from '../hooks.js';
import { newId } from '../ids.js';
import { parseBody } from '../validate.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { isBlocked, recordFailure } from '../auth/limiter.js';
import { authHook, createSession, toPublicUser } from '../auth/session.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const rateLimited = () => new AppError(429, 'rate_limited', 'Too many failed logins, try again later');

const RegisterBody = Type.Object({
  email: Type.String({ minLength: 3, maxLength: 254, pattern: EMAIL_RE.source }),
  password: Type.String({ minLength: 10, maxLength: 1024 }),
  name: Type.String({ minLength: 1, maxLength: 200 }),
});
const LoginBody = Type.Object({
  email: Type.String({ minLength: 1, maxLength: 254 }),
  password: Type.String({ minLength: 1, maxLength: 1024 }),
});

export default async function auth(app: FastifyInstance) {
  // Install the real session check unless something (a framework test) already set a hook.
  if (!getAuthHook()) setAuthHook(authHook);

  app.post('/api/auth/register', async (req, reply) => {
    const b = parseBody(req, RegisterBody);
    const hash = await hashPassword(b.password); // no DB connection held while hashing
    const out = await withTx(async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO users (id, email, email_lc, name, password_hash) VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, name, created_at`,
        [newId('usr'), b.email, b.email.toLowerCase(), b.name, hash],
      ); // duplicate -> users_email_lc_key -> 409 email_taken (constraints/auth.ts)
      return { user: toPublicUser(rows[0]), token: await createSession(tx, rows[0].id) };
    });
    return reply.status(201).send(out);
  });

  app.post('/api/auth/login', async (req, reply) => {
    const b = parseBody(req, LoginBody);
    const key = b.email.toLowerCase();
    if (isBlocked(key)) throw rateLimited(); // before hashing; adds no timestamp
    const { rows } = await pool.query(
      `SELECT id, email, name, created_at, password_hash FROM users WHERE email_lc = $1`,
      [key],
    );
    const ok = await verifyPassword(rows[0]?.password_hash ?? null, b.password);
    if (!ok) {
      if (recordFailure(key)) throw rateLimited();
      throw unauthorized('Invalid email or password');
    }
    const token = await createSession(pool, rows[0].id);
    return reply.status(200).send({ user: toPublicUser(rows[0]), token });
  });

  app.post('/api/auth/logout', { config: { auth: true } }, async (req, reply) => {
    await pool.query(`UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [req.tokenHash]);
    return reply.status(204).send();
  });

  app.get('/api/me', { config: { auth: true } }, async (req) => ({ user: req.user }));
}
