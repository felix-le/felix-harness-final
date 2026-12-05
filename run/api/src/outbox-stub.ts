// Seam owned by J11 (webhook registry): J11 replaces the body with the real outbox insert.
// The exported signature stays. J5/J6/J7 call it from the start.
import type { Tx } from './db.js';

export async function emit(_tx: Tx, _orgId: string, _type: string, _data: unknown): Promise<void> {
  /* no-op until J11 */
}
