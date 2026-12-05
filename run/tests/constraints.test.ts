import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mapError } from '../api/src/errors.js';
import { loadConstraints, registerConstraints, constraintFor, unregisteredConstraints } from '../api/src/constraints.js';

beforeAll(async () => {
  await setupDb();
  await loadConstraints();
});

afterAll(async () => {
  await closeDb();
});

describe('constraint registry', () => {
  it('every constraint in the public schema is registered', async () => {
    expect(await unregisteredConstraints(pool)).toEqual([]);
  });

  it('an unregistered constraint is reported', async () => {
    await pool.query('CREATE TABLE public.zz_probe (id int CONSTRAINT zz_probe_pkey PRIMARY KEY)');
    try {
      expect(await unregisteredConstraints(pool)).toContain('zz_probe_pkey');
    } finally {
      await pool.query('DROP TABLE public.zz_probe');
    }
  });

  it('base tables are registered as internal', () => {
    expect(constraintFor('app_secrets_pkey')?.code).toBe('internal');
    expect(constraintFor('schema_migrations_pkey')?.code).toBe('internal');
    expect(constraintFor('nope_key')).toBeUndefined();
  });

  it('loadConstraints reads every file of a directory (job registries)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'constraints-'));
    try {
      writeFileSync(join(dir, 'probe.mjs'), `export default { probe_dir_key: { status: 409, code: 'email_taken' } };`);
      await loadConstraints(dir);
      expect(constraintFor('probe_dir_key')).toEqual({ status: 409, code: 'email_taken' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('constraint to error mapping', () => {
  it('a unique violation of a registered constraint uses the registered status and code', () => {
    registerConstraints({ probe_unique_key: { status: 409, code: 'slug_taken' } });
    const m = mapError(Object.assign(new Error('dup'), { code: '23505', constraint: 'probe_unique_key' }));
    expect(m.status).toBe(409);
    expect(m.code).toBe('slug_taken');
  });
  it('an unregistered unique violation is 409 conflict', () => {
    const m = mapError(Object.assign(new Error('dup'), { code: '23505', constraint: 'unknown_key' }));
    expect(m).toMatchObject({ status: 409, code: 'conflict' });
  });
  it('a check violation uses its registered mapping', () => {
    registerConstraints({ probe_chk: { status: 400, code: 'validation_error' } });
    const m = mapError(Object.assign(new Error('chk'), { code: '23514', constraint: 'probe_chk' }));
    expect(m).toMatchObject({ status: 400, code: 'validation_error' });
  });
  it('a foreign key violation is 404 not_found', () => {
    const m = mapError(Object.assign(new Error('fk'), { code: '23503', constraint: 'x_fkey' }));
    expect(m).toMatchObject({ status: 404, code: 'not_found' });
  });
  it('an unregistered check violation is a bug: 500 internal', () => {
    const m = mapError(Object.assign(new Error('chk'), { code: '23514', constraint: 'never_registered_chk' }));
    expect(m).toMatchObject({ status: 500, code: 'internal' });
  });
});
