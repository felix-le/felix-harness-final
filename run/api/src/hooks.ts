// Extension points so later jobs add behaviour without editing app.ts / server.ts.
import type { FastifyReply, FastifyRequest } from 'fastify';

export type AuthHook = (req: FastifyRequest, reply: FastifyReply) => Promise<void> | void;
let authHook: AuthHook | null = null;

/** J2 installs the session check. app.ts runs it in `onRequest` for every route with `config: { auth: true }`,
 *  before the oversize-body hook (401 before 413). */
export function setAuthHook(fn: AuthHook | null): void {
  authHook = fn;
}
export const getAuthHook = (): AuthHook | null => authHook;

type Fn = () => void | Promise<void>;
const startFns: Fn[] = [];
const stopFns: Fn[] = [];

/** Register work that starts after the server listens (loops, sweepers). */
export const onStart = (fn: Fn): void => void startFns.push(fn);
/** Register cleanup that runs when the app closes (stop handles). */
export const onStop = (fn: Fn): void => void stopFns.push(fn);

export async function runStartHooks(): Promise<void> {
  for (const f of startFns) await f();
}
export async function runStopHooks(): Promise<void> {
  for (const f of stopFns.splice(0)) await f();
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Route needs a valid session (J2). Checked in onRequest, before the body is read. */
    auth?: boolean;
  }
}
