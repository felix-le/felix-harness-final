import argon2 from 'argon2';

// CAPACITY §2b: argon2id m=19,456 KiB, t=2, p=1.
const opts = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (p: string): Promise<string> => argon2.hash(p, opts);

let dummy: Promise<string> | null = null;
/** Verify against the user's hash, or against a throwaway hash when the user does not exist (same cost). */
export async function verifyPassword(hash: string | null, password: string): Promise<boolean> {
  if (hash === null) {
    dummy ??= hashPassword('dummy-password-for-timing');
    await argon2.verify(await dummy, password).catch(() => false);
    return false;
  }
  return argon2.verify(hash, password).catch(() => false);
}
