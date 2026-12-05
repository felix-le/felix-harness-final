import type { Tx } from '../db.js';
import { conflict } from '../errors.js';
import { onInventoryReleased } from '../inventory-stub.js';
import { releaseOrderSeats } from '../seats/seats.js';
import { lockPromos, releaseDead } from '../promo/redeem.js';
import { buyerOnly, lockInventory } from './pay.js';
import { orderWithItems, visibleOrder } from './read.js';

/** Cancel check order: 404 -> 403 -> 409. One conditional UPDATE; inventory is freed in the same transaction. */
export async function cancelOrder(tx: Tx, userId: string, orderId: string) {
  const v = await buyerOnly(tx, orderId, userId);
  const ids = await lockInventory(tx, v.event_id, orderId);
  const pid = (await tx.query(`SELECT promo_id FROM orders WHERE id = $1`, [orderId])).rows[0]?.promo_id as string | null | undefined;
  if (pid) await lockPromos(tx, [pid]); // promo row before the order row (T2.4)
  const upd = await tx.query(
    `UPDATE orders SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status = 'pending' AND expires_at > clock_timestamp() RETURNING id`,
    [orderId, userId],
  );
  if (!upd.rowCount) throw conflict('Order is not pending', 'invalid_order_state');
  await releaseOrderSeats(tx, [orderId]);
  if (pid) await releaseDead(tx, [pid]);
  await onInventoryReleased(tx, ids);
  return { order: await orderWithItems(tx, await visibleOrder(tx, orderId, userId)) };
}
