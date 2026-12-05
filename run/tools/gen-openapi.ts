// tools/gen-openapi.ts — regenerate docs/openapi.json from the running app's
// swagger plugin, plus a deterministic CONTRACT overlay for auth, error shape
// and error codes (from docs/CONTRACT.md §5).
//
// Usage: DATABASE_URL=<redacted> node tools/gen-openapi.ts
//
// The overlay is the CONTRACT's values, not the swagger defaults:
//  - protected routes get Bearer security + 401 UNAUTHENTICATED,
//  - error bodies are flat {"error": "<CODE>", "message": "<text>"},
//  - each operation lists its own error codes,
//  - a 503 SERVICE_UNAVAILABLE is added on every operation.
import { buildApp } from '../api/src/app.js';
import { pool } from '../api/src/db.js';
import { runMigrations } from '../api/src/db/migrate.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// TODO(J7): fill from docs/CONTRACT.md §5 — one row per operation:
// [status, code, description]. Never invent a code the CONTRACT does not state.
// The table must be non-empty when this tool runs; an empty table fails loudly
// (see the guard at the top of main()).
const ERRORS: Record<string, Array<[number, string, string]>> = {};

// TODO(J7): fill from docs/CONTRACT.md — the operations that require a Bearer
// token. Every operation listed here gets Bearer security + 401 UNAUTHENTICATED.
const PROTECTED = new Set<string>([]);

// TODO(J7): fill from docs/CONTRACT.md — the operations whose success status is
// 201 (created) instead of the swagger default 200.
const CREATED = new Set<string>([]);

const ERROR_BODY = {
  type: 'object',
  properties: { error: { type: 'string' }, message: { type: 'string' } },
  required: ['error', 'message'],
};

async function main() {
  // Fail loudly if the ERRORS table was never filled from CONTRACT §5:
  // an empty table would silently ship a spec with no error codes.
  if (Object.keys(ERRORS).length === 0) {
    console.error(
      'gen-openapi: ERRORS table is empty — fill it from docs/CONTRACT.md §5 ' +
        '(one row per operation: [status, code, description]) before running. TODO(J7).',
    );
    process.exit(1);
  }
  await runMigrations();
  const app = buildApp();
  await app.ready();
  const spec = app.swagger() as Record<string, any>;
  const paths = spec.paths as Record<string, Record<string, any>>;
  for (const [route, methods] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(methods)) {
      const key = `${method.toLowerCase()} ${route}`;
      if (PROTECTED.has(key)) {
        op.security = [{ bearerAuth: [] }];
        op.responses['401'] = {
          description: 'Missing or invalid token',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
        };
      }
      if (CREATED.has(key) && op.responses['200']) {
        op.responses['201'] = op.responses['200'];
        op.responses['201'].description = 'Created';
        delete op.responses['200'];
      }
      const errs = ERRORS[key];
      if (errs) {
        for (const [status, code, desc] of errs) {
          op.responses[String(status)] = {
            description: desc,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorBody' },
                example: { error: code, message: desc },
              },
            },
          };
        }
      }
      op.responses['503'] = {
        description: 'Service unavailable',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorBody' },
            example: { error: 'SERVICE_UNAVAILABLE', message: 'Service unavailable' },
          },
        },
      };
    }
  }
  spec.components = spec.components ?? {};
  spec.components.securitySchemes = {
    bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
  };
  spec.components.schemas = spec.components.schemas ?? {};
  spec.components.schemas.ErrorBody = ERROR_BODY;
  const out = path.resolve(__dirname, '..', 'docs', 'openapi.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(spec, null, 2) + '\n');
  console.log(`wrote ${out}`);
  await app.close();
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
