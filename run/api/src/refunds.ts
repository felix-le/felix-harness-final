// Refund of specific tickets: price_paid + tax per ticket, the fee is kept; refunded_cents is stored in the same UPDATE as the void (I36).
// Lock order (plan.md): event FOR SHARE -> ticket types ascending id -> order -> tickets ascending id.
import { createHash } from 'node:crypto';
import type { Tx } from './db.js';
import { AppError, conflict, notFound, validation } from './errors.js';
import { newId } from './ids.js';
import { releaseTicketSeats } from './seats/seats.js';
import { onInventoryReleased } from './inventory-stub.js';
import { emit } from './outbox-stub.js';
import { lockKey, lookup, parseKey, store } from './orders/idempotency.js';
import { orderWithItems, visibleOrder, ORD_ID_RE } from './orders/read.js';

const SCOPE = 'refund';
const MAX_TICKETS = 1000;

/** Request ids: array of 1..1000 strings, deduped keeping request order (400 otherwise). */
export function parseTicketIds(raw: unknown): string[] {
  const ids = (raw as any)?.ticket_ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_TICKETS) throw validation('ticket_ids must be 1..1000 ids');
  for (const i of ids) if (typeof i !== 'string' || i.length < 1 || i.length > 200 || i.includes('\u0000')) throw validation('Invalid ticket id');
  return [...new Set(ids as string[])];
}

const hashOf = (orderId: string, ids: string[]) => createHash('sha256').update(JSON.stringify([orderId, [...ids].sort()])).digest('hex');

export const toRefund = (r: any, ticketIds: string[]) => ({
  id: r.id,
  order_id: r.order_id,
  amount_cents: r.amount_cents as number,
  ticket_ids: ticketIds,
  created_at: r.created_at.toISOString(),
});

export type RefundResult = { status: number; body: { refund: ReturnType<typeof toRefund>; order: any } };

/** Caller is already known to be an owner of `orgId`. Check order: 404 order -> 400 key/body -> replay/409 key -> 400 foreign ticket -> 409 order state -> 409 per ticket. */
export async function refundTickets(tx: Tx, userId: string, orgId: string, orderId: string, keyHeader: unknown, rawBody: unknown): Promise<RefundResult> {
  const ord = ORD_ID_RE.test(orderId) ? (await tx.query(`SELECT id, event_id FROM orders WHERE id = $1 AND org_id = $2`, [orderId, orgId])).rows[0] : null;
  if (!ord) throw notFound();
  const key = parseKey(keyHeader);
  const ids = parseTicketIds(rawBody);

  await lockKey(tx, userId, SCOPE, key);
  const hash = hashOf(orderId, ids);
  const prior = await lookup(tx, userId, SCOPE, key, hash);
  if (prior === 'conflict') throw conflict('Idempotency-Key reused with a different request', 'idempotency_conflict');
  if (prior) return prior;

  // Ticket ids belong to the order (400). order_id of a ticket never changes, so an unlocked read is safe.
  const own = await tx.query(`SELECT id, ticket_type_id FROM tickets WHERE order_id = $1 AND id = ANY($2::text[])`, [orderId, ids]);
  if (own.rowCount !== ids.length) throw validation('Ticket does not belong to this order');
  const ttIds = [...new Set(own.rows.map((r: any) => r.ticket_type_id as string))].sort();

  await tx.query(`SELECT id FROM events WHERE id = $1 FOR SHARE`, [ord.event_id]);
  // With the event share-locked its team cannot move any more: re-check visibility now; gone from the caller's coverage = 404, tx rolls back.
  if (!(await visibleOrder(tx, orderId, userId))) throw notFound('Order not found');
  await tx.query(`SELECT id FROM ticket_types WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [ttIds]);
  const locked = (await tx.query(`SELECT status FROM orders WHERE id = $1 AND org_id = $2 FOR UPDATE`, [orderId, orgId])).rows[0];
  if (!locked || (locked.status !== 'paid' && locked.status !== 'partially_refunded')) throw conflict('Order cannot be refunded', 'invalid_order_state');
  const trows = (
    await tx.query(`SELECT id, status, price_paid_cents, tax_cents, ticket_type_id FROM tickets WHERE order_id = $1 AND id = ANY($2::text[]) ORDER BY id FOR UPDATE`, [orderId, ids])
  ).rows;
  const byId = new Map(trows.map((t: any) => [t.id as string, t]));
  for (const id of ids) {
    const t: any = byId.get(id);
    if (t.status === 'void') throw conflict('Ticket already refunded', 'already_refunded');
    if (t.status === 'checked_in') throw conflict('Ticket already checked in', 'ticket_checked_in');
  }

  const upd = await tx.query(`UPDATE tickets SET status = 'void', refunded_cents = price_paid_cents + tax_cents WHERE order_id = $1 AND id = ANY($2::text[]) AND status = 'valid' RETURNING ticket_type_id`, [orderId, ids]);
  if (upd.rowCount !== ids.length) throw conflict('Ticket already refunded', 'already_refunded');
  await releaseTicketSeats(tx, ids);
  const perType = new Map<string, number>();
  for (const r of upd.rows) perType.set(r.ticket_type_id, (perType.get(r.ticket_type_id) ?? 0) + 1);
  await tx.query(
    `UPDATE ticket_types tt SET sold_qty = tt.sold_qty - d.n FROM (SELECT unnest($1::text[]) AS id, unnest($2::int[]) AS n) d WHERE tt.id = d.id`,
    [[...perType.keys()], [...perType.values()]],
  );

  const amount = trows.reduce((s: number, t: any) => s + Number(t.price_paid_cents) + Number(t.tax_cents), 0);
  const refundId = newId('ref');
  const ins = await tx.query(
    `INSERT INTO refunds (id, org_id, order_id, amount_cents, reason) VALUES ($1, $2, $3, $4, 'refund') RETURNING id, order_id, amount_cents, created_at`,
    [refundId, orgId, orderId, amount],
  );
  await tx.query(`INSERT INTO refund_tickets (refund_id, ticket_id, pos) SELECT $1, t.id, t.ord FROM unnest($2::text[]) WITH ORDINALITY AS t(id, ord)`, [refundId, ids]);
  await tx.query(`INSERT INTO ledger_entries (id, org_id, order_id, refund_id, type, amount_cents) VALUES ($1, $2, $3, $4, 'refund', $5)`, [newId('led'), orgId, orderId, refundId, amount]);
  const left = await tx.query(`SELECT 1 FROM tickets WHERE order_id = $1 AND status <> 'void' LIMIT 1`, [orderId]);
  const next = left.rowCount ? 'partially_refunded' : 'refunded';
  const up = await tx.query(`UPDATE orders SET status = $2 WHERE id = $1 AND status IN ('paid', 'partially_refunded') RETURNING id`, [orderId, next]);
  if (!up.rowCount) throw new AppError(500, 'internal', 'Internal error');

  const refund = toRefund(ins.rows[0], ids);
  const order = await orderWithItems(tx, await visibleOrder(tx, orderId, userId));
  await onInventoryReleased(tx, ttIds);
  await emit(tx, orgId, 'order.refunded', { order, refund }, ord.event_id);
  const body = { refund, order };
  await store(tx, userId, SCOPE, key, hash, 201, body);
  return { status: 201, body };
}
