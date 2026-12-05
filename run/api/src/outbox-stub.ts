// Seam owned by J11: the real outbox insert. J5/J6/J7 call it inside their transaction.
import type { Tx } from './db.js';
import { insertEvent } from './webhooks/outbox.js';

export async function emit(tx: Tx, orgId: string, type: string, data: unknown): Promise<void> {
  await insertEvent(tx, orgId, type, data);
}
