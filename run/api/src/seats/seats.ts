// Reserved seats (twist 2, I35). Every seat write runs under the ticket type row lock (lock order: event ->
// ticket types ascending id -> seat rows ascending id -> orders -> tickets). Seats held by a pending order past
// expires_at read as available (D76), so the hold UPDATE may take them without waiting for the sweeper.
import type { Tx } from '../db.js';
import { conflict, validation } from '../errors.js';

export const MAX_SEATS = 5000;
export const LABEL_RE = /^[A-Za-z0-9-]{1,10}$/;

/** True when the seat row `s` is held by an order that is still live (pending and not past expires_at). */
const LIVE_HOLD = `EXISTS (SELECT 1 FROM orders o WHERE o.id = s.order_id AND o.status = 'pending' AND o.expires_at > clock_timestamp())`;
/** Seat `s` can be taken now: available, or held by an order that is no longer live. */
export const TAKEABLE = `(s.status = 'available' OR (s.status = 'held' AND NOT ${LIVE_HOLD}))`;
/** Effective status of seat `s` for the map. */
export const EFFECTIVE_STATUS = `(CASE WHEN s.status = 'held' AND NOT ${LIVE_HOLD} THEN 'available' ELSE s.status END)`;

/** Labels for a seated create: 1..5000, 1-10 chars of letters, digits, hyphens, unique ignoring case. 400 otherwise. */
export function checkCreateLabels(labels: string[]): void {
  if (labels.length < 1 || labels.length > MAX_SEATS) throw validation('seats must hold 1 to 5000 labels');
  const seen = new Set<string>();
  for (const l of labels) {
    if (!LABEL_RE.test(l)) throw validation('Invalid seat label');
    const k = l.toLowerCase();
    if (seen.has(k)) throw validation('Duplicate seat label');
    seen.add(k);
  }
}

/** One bulk statement for all labels (WITH ORDINALITY gives the creation order). */
export async function insertSeats(tx: Tx, ticketTypeId: string, labels: string[]): Promise<void> {
  await tx.query(
    `INSERT INTO seats (ticket_type_id, label, seq) SELECT $1, u.label, u.ord FROM unnest($2::text[]) WITH ORDINALITY AS u(label, ord)`,
    [ticketTypeId, labels],
  );
}

/** Canonical (as created) labels for the lower-cased request labels; any unknown label is a 400. Seats never change after create. */
export async function resolveLabels(db: Tx, ticketTypeId: string, lowerLabels: string[]): Promise<Map<string, string>> {
  const { rows } = await db.query(`SELECT label FROM seats WHERE ticket_type_id = $1 AND lower(label) = ANY($2::text[])`, [ticketTypeId, lowerLabels]);
  if (rows.length !== lowerLabels.length) throw validation('Unknown seat label');
  return new Map(rows.map((r: any) => [String(r.label).toLowerCase(), r.label as string]));
}

/**
 * Hold seats for an order (same transaction as the order insert; the order FK is deferred). Rows are locked in ascending id
 * first (waits for a concurrent holder), then ONE conditional UPDATE takes the available ones; row count must equal the request,
 * else 409 seat_unavailable and the transaction rolls back, holding nothing (I35).
 */
export async function holdSeats(tx: Tx, orderId: string, byTt: Map<string, string[]>): Promise<void> {
  for (const ttId of [...byTt.keys()].sort()) {
    const labels = byTt.get(ttId)!;
    await tx.query(`SELECT id FROM seats WHERE ticket_type_id = $1 AND lower(label) = ANY($2::text[]) ORDER BY id FOR UPDATE`, [ttId, labels]);
    const upd = await tx.query(
      `UPDATE seats s SET status = 'held', order_id = $3, ticket_id = NULL
        WHERE s.ticket_type_id = $1 AND lower(s.label) = ANY($2::text[]) AND ${TAKEABLE}
        RETURNING s.id`,
      [ttId, labels, orderId],
    );
    if (upd.rowCount !== labels.length) throw conflict('Seat is not available', 'seat_unavailable');
  }
}

/** Order create hook (C2 position: after idempotency and the ticket type locks). */
export async function reserveSeats(tx: Tx, orderId: string, byTt: Map<string, string[]>): Promise<void> {
  if (byTt.size) await holdSeats(tx, orderId, byTt);
}

/** Held seats of these orders become available (expiry, cancel). Call under the ticket type locks. */
export async function releaseOrderSeats(tx: Tx, orderIds: string[]): Promise<void> {
  if (!orderIds.length) return;
  await tx.query(`UPDATE seats SET status = 'available', order_id = NULL, ticket_id = NULL WHERE order_id = ANY($1::text[]) AND status = 'held'`, [orderIds]);
}

/** Sold seats of these tickets become available (refund). */
export async function releaseTicketSeats(tx: Tx, ticketIds: string[]): Promise<void> {
  if (!ticketIds.length) return;
  await tx.query(`UPDATE seats SET status = 'available', order_id = NULL, ticket_id = NULL WHERE ticket_id = ANY($1::text[])`, [ticketIds]);
}

/** Event cancel: every seat of the event's ticket types goes back to available (tickets void, pending orders cancelled). */
export async function releaseEventSeats(tx: Tx, eventId: string): Promise<void> {
  await tx.query(
    `UPDATE seats SET status = 'available', order_id = NULL, ticket_id = NULL
      WHERE ticket_type_id IN (SELECT id FROM ticket_types WHERE event_id = $1 AND seated) AND status <> 'available'`,
    [eventId],
  );
}

/** Tickets just issued for an order: the seats they carry become sold (same transaction as the ticket insert). */
export async function sellSeats(tx: Tx, orderId: string): Promise<void> {
  await tx.query(
    `UPDATE seats s SET status = 'sold', ticket_id = t.id
       FROM tickets t
      WHERE t.order_id = $1 AND t.seat IS NOT NULL AND s.order_id = $1 AND s.ticket_type_id = t.ticket_type_id AND lower(s.label) = lower(t.seat)`,
    [orderId],
  );
}

/** Waitlist promotion on a seated type: hold the lowest available seat (creation order) for the order. Caller holds the ticket type lock. */
export async function holdLowestSeat(tx: Tx, orderId: string, ticketTypeId: string): Promise<string | null> {
  const pick = await tx.query(
    `SELECT s.id FROM seats s WHERE s.ticket_type_id = $1 AND ${TAKEABLE} ORDER BY s.seq LIMIT 1 FOR UPDATE OF s`,
    [ticketTypeId],
  );
  if (!pick.rowCount) return null;
  const upd = await tx.query(
    `UPDATE seats s SET status = 'held', order_id = $2, ticket_id = NULL WHERE s.id = $1 AND ${TAKEABLE} RETURNING s.label`,
    [pick.rows[0].id, orderId],
  );
  return upd.rowCount ? (upd.rows[0].label as string) : null;
}

/** Labels as ordered, stored on the order items (same transaction as the order insert). */
export async function saveOrderSeats(tx: Tx, orderId: string, canon: Map<string, string[]>): Promise<void> {
  for (const [ttId, labels] of canon)
    await tx.query(`UPDATE order_items SET seats = $3::text[] WHERE order_id = $1 AND ticket_type_id = $2`, [orderId, ttId, labels]);
}
