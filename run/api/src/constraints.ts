// Constraint name -> error. Each job registers its own names in api/src/constraints/<job>.ts
// (default export: Record<name, {status, code}>); loadConstraints() picks every file up at start.
// tests/constraints.test.ts fails when a constraint in the public schema is missing here.
import { readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type pg from 'pg';
import { setConstraintLookup } from './errors.js';

export type ConstraintInfo = { status: number; code: string };
export type ConstraintMap = Record<string, ConstraintInfo>;

const registry = new Map<string, ConstraintInfo>();
const INTERNAL: ConstraintInfo = { status: 500, code: 'internal' };

export function registerConstraints(map: ConstraintMap): void {
  for (const [name, info] of Object.entries(map)) registry.set(name, info);
}
export const constraintFor = (name: string): ConstraintInfo | undefined => registry.get(name);
setConstraintLookup(constraintFor);

registerConstraints({
  app_secrets_pkey: INTERNAL,
  app_secrets_single_chk: INTERNAL,
  schema_migrations_pkey: INTERNAL,
});

const here = dirname(fileURLToPath(import.meta.url));

export async function loadConstraints(dir: string = join(here, 'constraints')): Promise<void> {
  if (!existsSync(dir)) return;
  const files = readdirSync(dir)
    .filter((f) => /\.(ts|js|mjs)$/.test(f) && !f.endsWith('.d.ts'))
    .sort();
  for (const f of files) {
    const mod = await import(pathToFileURL(join(dir, f)).href);
    if (mod.default) registerConstraints(mod.default as ConstraintMap);
  }
}

/** Names of constraints in the public schema that no job registered. */
export async function unregisteredConstraints(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ conname: string }>(
    `SELECT c.conname FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE n.nspname = 'public' ORDER BY c.conname`,
  );
  return [...new Set(rows.map((r) => r.conname))].filter((n) => !registry.has(n));
}
