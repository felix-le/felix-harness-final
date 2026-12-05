// Registers every api/src/routes/*.ts (default export: async (app) => void). No shared registration file.
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';

const here = dirname(fileURLToPath(import.meta.url));

export async function loadRoutes(app: FastifyInstance): Promise<void> {
  const files = readdirSync(here)
    .filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts') && !f.startsWith('_'))
    .sort();
  for (const f of files) {
    const mod = await import(pathToFileURL(join(here, f)).href);
    if (typeof mod.default === 'function') await app.register(mod.default);
  }
}
