// Body validation runs INSIDE the handler, after 404/403 (docs/CONTRACT.md §0): Fastify's own
// validation is a no-op (see app.ts); route schemas exist for OpenAPI only. coerceTypes stays off.
import type { FastifyRequest } from 'fastify';
import { Value } from '@sinclair/typebox/value';
import type { Static, TSchema } from '@sinclair/typebox';
import { validation } from './errors.js';

/** Handed to the handler by the content-type parsers when the body is malformed, empty or not JSON. */
export const BAD_BODY = Symbol('bad_body');

/** True when any string (or key) contains a NUL byte. */
export function hasNul(root: unknown): boolean {
  const stack: unknown[] = [root];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') {
      if (v.includes('\u0000')) return true;
    } else if (Array.isArray(v)) {
      for (const x of v) stack.push(x);
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (k.includes('\u0000')) return true;
        stack.push(x);
      }
    }
  }
  return false;
}

const MAX_DEPTH = 64;

/** True when nesting exceeds MAX_DEPTH (iterative, so never overflows the stack). */
export function tooDeep(root: unknown): boolean {
  const stack: Array<[unknown, number]> = [[root, 1]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (v && typeof v === 'object') {
      if (d > MAX_DEPTH) return true;
      for (const x of Object.values(v)) stack.push([x, d + 1]);
    }
  }
  return false;
}

/** Check a value against a TypeBox schema (no coercion). Unknown fields are dropped, never stored. */
export function check<T extends TSchema>(schema: T, value: unknown): Static<T> {
  if (value === BAD_BODY || value === undefined || tooDeep(value) || hasNul(value) || !Value.Check(schema, value)) throw validation();
  return Value.Clean(schema, structuredClone(value)) as Static<T>;
}

export const parseBody = <T extends TSchema>(req: FastifyRequest, schema: T): Static<T> => check(schema, req.body);
