import type { Tx } from '../db.js';
import { releaseOrderSeats } from '../seats/seats.js';
import { onInventoryReleased } from '../inventory-stub.js';
import { lockPromos, releaseDead, stalePromoIds } from '../promo/redeem.js';

/**
 * Mark unpaid, past-deadline orders on these ticket types `expired`. Call under the ticket-type locks.
 * SKIP LOCKED: an order a payer holds right now is skipped; its units are free anyway because every
 * held-units count compares expires_at with the clock.
 */
export async function expireDue(tx: Tx, ticketTypeIds: string[], extraPromoIds: string[] = []): Promise<string[]> {
  if (!ticketTypeIds.length) return [];
  // Lock order: ticket types (caller) -> promo rows ascending -> orders. Promos of stale holds are locked before the orders
  // are touched, and their redemptions are released in the same transaction (I33, C4 lazy release).
  const promoIds = [...new Set([...(await stalePromoIds(tx, ticketTypeIds)), ...extraPromoIds])].sort();
  await lockPromos(tx, promoIds);
  const { rows } = await tx.query(
    `UPDATE orders SET status = 'expired'
      WHERE id IN (SELECT o.id FROM orders o
                    WHERE o.status = 'pending' AND o.expires_at <= clock_timestamp()
                      AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.ticket_type_id = ANY($1::text[]))
                    ORDER BY o.id FOR UPDATE SKIP LOCKED)
      RETURNING id`,
    [ticketTypeIds],
  );
  await releaseDead(tx, promoIds);
  if (rows.length) {
    await releaseOrderSeats(tx, rows.map((r: any) => r.id));
    await onInventoryReleased(tx, ticketTypeIds);
  }
  return rows.map((r: any) => r.id);
}
