// Keyset pagination: ?limit= and an HMAC-signed ?cursor= bound to one list scope (docs/CONTRACT.md §0).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { pool } from './db.js';
import { validation } from './errors.js';

let cached: string | null = null;

/** Test hook: forget the cached secret (simulates a restart). */
export function resetCursorSecretCache(): void {
  cached = null;
}

async function secret(): Promise<string> {
  if (config.cursorSecretEnv) return config.cursorSecretEnv;
  if (cached) return cached;
  const got = await pool.query<{ cursor_secret: string }>('SELECT cursor_secret FROM app_secrets WHERE id = 1');
  if (!got.rowCount) throw new Error('app_secrets row missing (migration 000 not applied)');
  cached = got.rows[0].cursor_secret;
  return cached;
}

const sign = (payload: string, key: string) => createHmac('sha256', key).update(payload).digest('base64url');
const B64URL = /^[A-Za-z0-9_-]+$/;

export async function encodeCursor(seq: number, scope: string): Promise<string> {
  const payload = Buffer.from(JSON.stringify({ s: seq, c: scope })).toString('base64url');
  return `${payload}.${sign(payload, await secret())}`;
}

/** Returns the seq. Anything not issued by this server for this scope is 400 validation_error. */
export async function decodeCursor(token: string, scope: string): Promise<number> {
  const parts = token.split('.');
  if (parts.length !== 2 || !B64URL.test(parts[0]) || !B64URL.test(parts[1])) throw validation('Invalid cursor');
  const expected = Buffer.from(sign(parts[0], await secret()));
  const given = Buffer.from(parts[1]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw validation('Invalid cursor');
  let data: any;
  try {
    data = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    throw validation('Invalid cursor');
  }
  if (!data || data.c !== scope || !Number.isSafeInteger(data.s) || data.s < 0) throw validation('Invalid cursor');
  return data.s;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/** limit: default 50, >100 -> 100, <1 / non-integer / empty / repeated -> 400. cursor: repeated / empty / foreign -> 400. */
export async function parsePage(
  query: Record<string, unknown> | undefined,
  scope: string,
): Promise<{ limit: number; afterSeq: number | null }> {
  const q = query ?? {};
  let limit = DEFAULT_LIMIT;
  if (q.limit !== undefined) {
    if (typeof q.limit !== 'string' || !/^\d+$/.test(q.limit)) throw validation('Invalid limit');
    const n = Number(q.limit);
    if (!Number.isSafeInteger(n) || n < 1) throw validation('Invalid limit');
    limit = Math.min(n, MAX_LIMIT);
  }
  let afterSeq: number | null = null;
  if (q.cursor !== undefined) {
    if (typeof q.cursor !== 'string' || q.cursor === '') throw validation('Invalid cursor');
    afterSeq = await decodeCursor(q.cursor, scope);
  }
  return { limit, afterSeq };
}

/** Pass up to limit+1 rows ordered by seq. next_cursor is null unless a (limit+1)th row exists. */
export async function buildPage<T extends { seq: number }>(
  rows: T[],
  limit: number,
  scope: string,
  map: (row: T) => unknown = (r) => r,
): Promise<{ items: unknown[]; next_cursor: string | null }> {
  const page = rows.slice(0, limit);
  const next = rows.length > limit ? await encodeCursor(page[page.length - 1].seq, scope) : null;
  return { items: page.map(map), next_cursor: next };
}
