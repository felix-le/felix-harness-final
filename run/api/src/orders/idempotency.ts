import { createHash } from 'node:crypto';
import type { Tx } from '../db.js';
import { validation } from '../errors.js';

const KEY_RE = /^[\x20-\x7e]{1,255}$/;

export function parseKey(h: unknown): string {
  if (typeof h !== 'string' || !KEY_RE.test(h)) throw validation('Invalid Idempotency-Key');
  return h;
}

/** Body identity: event id + lines merged by ticket type and sorted + seats (lower-cased, sorted) + promo code (trimmed, upper-cased; none = absent). */
export const hashOf = (eventId: string, merged: Map<string, number>, seats?: Map<string, string[]>, promo: string | null = null) => {
  const lines = [...merged.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const seated = seats?.size ? [...seats.entries()].map(([t, l]) => [t, l.map((x) => x.toLowerCase()).sort()]).sort((a, b) => (a[0] < b[0] ? -1 : 1)) : null;
  return createHash('sha256').update(JSON.stringify([eventId, lines, ...(seated ? [seated] : []), ...(promo ? [promo] : [])])).digest('hex');
};

/** Serialise concurrent requests that share (user, scope, key) until commit. */
export async function lockKey(tx: Tx, userId: string, scope: string, key: string): Promise<void> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`${userId}\u0001${scope}\u0001${key}`]);
}

export type Stored = { status: number; body: any } | 'conflict' | null;

/** Keys count for 24 h; an older row is deleted so the key can be reused. */
export async function lookup(tx: Tx, userId: string, scope: string, key: string, hash: string): Promise<Stored> {
  const { rows } = await tx.query(
    `SELECT request_hash, status_code, response, (created_at > now() - interval '24 hours') AS fresh
       FROM idempotency_keys WHERE user_id = $1 AND scope = $2 AND key = $3`,
    [userId, scope, key],
  );
  const r = rows[0];
  if (!r) return null;
  if (!r.fresh) {
    await tx.query(`DELETE FROM idempotency_keys WHERE user_id = $1 AND scope = $2 AND key = $3`, [userId, scope, key]);
    return null;
  }
  return r.request_hash === hash ? { status: r.status_code, body: r.response } : 'conflict';
}

export async function store(tx: Tx, userId: string, scope: string, key: string, hash: string, status: number, body: unknown) {
  await tx.query(
    `INSERT INTO idempotency_keys (user_id, scope, key, request_hash, status_code, response) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [userId, scope, key, hash, status, JSON.stringify(body)],
  );
}
