// Seam owned by J8 (waitlist): release + promotion run in the caller's transaction, under the ticket-type locks.
import type { Tx } from './db.js';
import { promoteWaitlist } from './waitlist.js';

export async function onInventoryReleased(tx: Tx, ticketTypeIds: string[]): Promise<void> {
  await promoteWaitlist(tx, ticketTypeIds);
}
