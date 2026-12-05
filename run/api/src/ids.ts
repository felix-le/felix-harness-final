import { randomBytes } from 'node:crypto';

/** Opaque id: `<prefix>_<22 base64url chars>` from 16 random bytes. Prefixes: usr org evt tt ord tkt ref led whk dlv wl. */
export const newId = (prefix: string): string => `${prefix}_${randomBytes(16).toString('base64url')}`;
