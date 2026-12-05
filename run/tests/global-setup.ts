// Creates the maker-test database if missing, so the test service never shares a database with a running api.
import pg from 'pg';

export default async function setup(): Promise<void> {
  const url = new URL(process.env.DATABASE_URL || 'postgres://postgres:dev@localhost:5432/app');
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unsafe test database name: ${name}`);
  url.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query('SELECT pg_advisory_lock(727001)');
    const hit = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (!hit.rowCount) await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
}
