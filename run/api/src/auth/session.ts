import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { pool, type Tx } from '../db.js';
import { unauthorized } from '../errors.js';

export type PublicUser = { id: string; email: string; name: string; created_at: string };

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the auth hook on routes with `config: { auth: true }`. */
    user?: PublicUser;
    tokenHash?: string;
  }
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
export const newToken = (): string => randomBytes(32).toString('base64url');

export const toPublicUser = (r: { id: string; email: string; name: string; created_at: Date }): PublicUser => ({
  id: r.id,
  email: r.email,
  name: r.name,
  created_at: r.created_at.toISOString(),
});

/** Insert a 24 h session inside the caller's transaction/connection and return the raw token. */
export async function createSession(db: Tx | typeof pool, userId: string): Promise<string> {
  const token = newToken();
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, clock_timestamp() + interval '24 hours')`,
    [hashToken(token), userId],
  );
  return token;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Installed with setAuthHook: Bearer token -> live session -> req.user, else 401. */
export async function authHook(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const h = req.headers.authorization;
  const m = typeof h === 'string' ? /^Bearer ([^\s]+)$/.exec(h) : null;
  if (!m || !TOKEN_RE.test(m[1])) throw unauthorized();
  const tokenHash = hashToken(m[1]);
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.name, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()`,
    [tokenHash],
  );
  if (rows.length === 0) throw unauthorized();
  req.user = toPublicUser(rows[0]);
  req.tokenHash = tokenHash;
}
