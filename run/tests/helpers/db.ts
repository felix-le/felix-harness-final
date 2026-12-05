// DB helpers for maker tests. Test files run one after another (vitest.config.ts), so a TRUNCATE
// between files is safe. Seed data through the API; direct SQL must keep every invariant.
import { pool, migrate } from '../../api/src/db.js';

export { pool };

/** Apply migrations (idempotent, advisory-locked). Call once per test file in beforeAll. */
export async function setupDb(): Promise<void> {
  await migrate();
}

/** TRUNCATE every table except the migration bookkeeping and the secrets row. */
export async function resetDb(): Promise<void> {
  const { rows } = await pool.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename NOT IN ('schema_migrations', 'app_secrets')`,
  );
  if (rows.length === 0) return;
  const list = rows.map((r) => `"${r.tablename}"`).join(', ');
  await pool.query(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

export async function closeDb(): Promise<void> {
  await pool.end();
}
