import type { Tx } from '../db.js';
import { AppError, conflict, forbidden, notFound } from '../errors.js';
import { emit } from '../outbox-stub.js';
import { newId } from '../ids.js';
import { issueTickets } from './tickets.js';
import { ORD_ID_RE, getOrderBody, visibleOrder } from './read.js';

const OK_CARD = '4242424242424242';
const DECLINE_CARD = '4000000000000002';

/** Role gate shared by pay and cancel: 404 unseen, 403 org member who is not the buyer. */
export async function buyerOnly(tx: Tx, orderId: string, userId: string) {
  const v = await visibleOrder(tx, orderId, userId);
  if (!v) throw notFound();
  if (!v.is_buyer) throw forbidden();
  return v;
}

/** Locks in the create order: event FOR SHARE, then ticket types FOR UPDATE ascending id. Returns the ticket type ids. */
export async function lockInventory(tx: Tx, eventId: string, orderId: string): Promise<string[]> {
  await tx.query(`SELECT id FROM events WHERE id = $1 FOR SHARE`, [eventId]);
  const { rows } = await tx.query(`SELECT ticket_type_id FROM order_items WHERE order_id = $1 ORDER BY ticket_type_id`, [orderId]);
  const ids = rows.map((r: any) => r.ticket_type_id as string);
  await tx.query(`SELECT id FROM ticket_types WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [ids]);
  return ids;
}

/** Pay check order: 404 -> 403 -> 400 -> 409 -> 402. The state flip is one conditional UPDATE (I3). */
export async function payOrder(tx: Tx, userId: string, orderId: string, raw: unknown) {
  const v = await buyerOnly(tx, orderId, userId);
  const card = (raw as any)?.card_number;
  if (typeof card !== 'string' || (card !== OK_CARD && card !== DECLINE_CARD)) throw new AppError(400, 'invalid_card', 'Invalid card');

  await lockInventory(tx, v.event_id, orderId);
  const invalid = () => conflict('Order is not pending', 'invalid_order_state');
  if (card === DECLINE_CARD) {
    const live = await tx.query(`SELECT 1 FROM orders WHERE id = $1 AND status = 'pending' AND expires_at > clock_timestamp()`, [orderId]);
    if (!live.rowCount) throw invalid();
    throw new AppError(402, 'payment_declined', 'Payment declined');
  }
  const upd = await tx.query(
    `UPDATE orders SET status = 'paid', paid_at = clock_timestamp(), card_last4 = $2
      WHERE id = $1 AND user_id = $3 AND status = 'pending' AND expires_at > clock_timestamp() RETURNING id`,
    [orderId, card.slice(-4), userId],
  );
  if (!upd.rowCount) throw invalid();

  const { rows: items } = await tx.query(
    `SELECT oi.ticket_type_id, oi.quantity, oi.unit_price_cents, oi.paid_unit_cents, oi.fee_unit_cents, oi.tax_unit_cents, oi.seats, tt.name FROM order_items oi JOIN ticket_types tt ON tt.id = oi.ticket_type_id
      WHERE oi.order_id = $1 ORDER BY oi.ticket_type_id`,
    [orderId],
  );
  const u = (await tx.query(`SELECT email, name FROM users WHERE id = $1`, [userId])).rows[0];
  await issueTickets(tx, orderId, v.event_id, u, items.map((i: any) => ({ ticket_type_id: i.ticket_type_id, name: i.name, quantity: i.quantity, unit_price_cents: i.unit_price_cents, paid_unit_cents: i.paid_unit_cents, fee_unit_cents: i.fee_unit_cents, tax_unit_cents: i.tax_unit_cents, seats: i.seats })));
  const fresh = await visibleOrder(tx, orderId, userId);
  await tx.query(`INSERT INTO ledger_entries (id, org_id, order_id, type, amount_cents) VALUES ($1, $2, $3, 'payment', $4)`, [newId('led'), v.org_id, orderId, v.total_cents]);
  const body = await getOrderBody(tx, fresh);
  await emit(tx, v.org_id, 'order.paid', { order: body.order, tickets: body.tickets }, v.event_id);
  return body;
}
