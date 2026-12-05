import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { config } from './config.js';
import { unavailable } from './errors.js';

// BIGINT (money in cents, seq) arrives as a JS number; inputs are capped at 2^53-1 before they reach SQL.
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: config.poolMax,
  connectionTimeoutMillis: config.poolWaitMs,
  statement_timeout: config.statementTimeoutMs,
});
// An idle client that loses its connection must not crash the process.
pool.on('error', () => {});

export type Tx = pg.PoolClient;

const RETRYABLE = new Set(['40P01', '40001']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Run `fn` in one transaction. Deadlock (40P01) and serialization failure (40001) are retried up to
 * `config.deadlockRetries` times with 10-50 ms jitter, then answer 503 (never 500). Pool exhaustion is 503.
 */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>, p: pg.Pool = pool): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let client: pg.PoolClient;
    try {
      client = await p.connect();
    } catch {
      throw unavailable();
    }
    let destroy = false;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true)`, [
        String(config.statementTimeoutMs),
        String(config.lockTimeoutMs),
      ]);
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err: any) {
      try {
        await client.query('ROLLBACK');
      } catch {
        destroy = true;
      }
      if (RETRYABLE.has(err?.code)) {
        if (attempt < config.deadlockRetries) {
          await sleep(10 + Math.floor(Math.random() * 41));
          continue;
        }
        throw unavailable();
      }
      throw err;
    } finally {
      client.release(destroy);
    }
  }
}

const MIGRATION_LOCK = 727274;

function migrationsDir(): string {
  const candidates = [process.env.MIGRATIONS_DIR, join(process.cwd(), 'api/migrations')].filter(Boolean) as string[];
  const hit = candidates.find((d) => existsSync(d));
  if (!hit) throw new Error(`migrations directory not found (tried ${candidates.join(', ')})`);
  return hit;
}

/** Apply api/migrations/NNN_*.sql in order, once each, under a Postgres advisory lock. */
export async function migrate(dir: string = migrationsDir()): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SET statement_timeout = 0');
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text NOT NULL CONSTRAINT schema_migrations_pkey PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
    for (const f of files) {
      const done = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [f]);
      if (done.rowCount) continue;
      await client.query('BEGIN');
      try {
        await client.query(readFileSync(join(dir, f), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]);
      await client.query('RESET statement_timeout');
    } catch {
      /* connection is gone; the lock died with it */
    }
    client.release();
  }
}
