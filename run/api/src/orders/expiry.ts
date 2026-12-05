import type { Tx } from '../db.js';
import { onInventoryReleased } from '../inventory-stub.js';

/**
 * Mark unpaid, past-deadline orders on these ticket types `expired`. Call under the ticket-type locks.
 * SKIP LOCKED: an order a payer holds right now is skipped; its units are free anyway because every
 * held-units count compares expires_at with the clock.
 */
export async function expireDue(tx: Tx, ticketTypeIds: string[]): Promise<string[]> {
  if (!ticketTypeIds.length) return [];
  const { rows } = await tx.query(
    `UPDATE orders SET status = 'expired'
      WHERE id IN (SELECT o.id FROM orders o
                    WHERE o.status = 'pending' AND o.expires_at <= clock_timestamp()
                      AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.ticket_type_id = ANY($1::text[]))
                    ORDER BY o.id FOR UPDATE SKIP LOCKED)
      RETURNING id`,
    [ticketTypeIds],
  );
  if (rows.length) await onInventoryReleased(tx, ticketTypeIds);
  return rows.map((r: any) => r.id);
}
