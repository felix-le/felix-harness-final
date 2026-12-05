// Order reads. Every query is scoped to the caller (hard rule 6): buyer, or member of the order's org.
import { pool, type Tx } from '../db.js';
import { ORDER_COLS, toOrder, toTicket, serializeTicket, type Viewer } from './tickets.js';
import { notFound } from '../errors.js';
import { coveredEventSql } from '../teams/access.js';

type Db = Tx | typeof pool;

export const ORD_ID_RE = /^ord_[A-Za-z0-9_-]{22}$/;

export async function itemsOf(db: Db, orderIds: string[]): Promise<Map<string, any[]>> {
  const out = new Map<string, any[]>();
  if (!orderIds.length) return out;
  const { rows } = await db.query(
    `SELECT order_id, ticket_type_id, quantity, unit_price_cents, seats FROM order_items WHERE order_id = ANY($1::text[]) ORDER BY order_id, ticket_type_id`,
    [orderIds],
  );
  for (const r of rows) (out.get(r.order_id) ?? out.set(r.order_id, []).get(r.order_id)!).push(r);
  return out;
}

export async function ticketsOf(db: Db, orderId: string, viewer?: Viewer) {
  const { rows } = await db.query(
    `SELECT t.id, t.order_id, t.event_id, t.ticket_type_id, tt.name AS ticket_type_name, t.holder_email, t.holder_name, t.code,
            t.status, t.price_cents, t.transfer_count, t.price_paid_cents, t.fee_cents, t.tax_cents, t.refunded_cents, t.seat, t.checked_in_at, t.created_at
       FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id WHERE t.order_id = $1 ORDER BY t.seq`,
    [orderId],
  );
  return rows.map((r: any) => (viewer ? serializeTicket(r, viewer) : toTicket(r)));
}

/**
 * Twist 1 (rule 3, 4): is the event visible to this org member? null when the event is not in the org; owners see all,
 * everyone else only covered events. Callers answer 404 for both null and false (404 before 403 before 400).
 */
export async function eventCovered(db: Db, orgId: string, eventId: string, userId: string, role: string): Promise<boolean | null> {
  const owner = role === 'owner';
  const { rows } = await db.query(
    `SELECT ${owner ? 'true' : coveredEventSql('e', '$2', '$3')} AS ok FROM events e WHERE e.id = $1 AND e.org_id = $2`,
    owner ? [eventId, orgId] : [eventId, orgId, userId],
  );
  return rows[0] ? !!rows[0].ok : null;
}

/** Throws 404 unless the event exists in the org and the member covers it. */
export async function assertEventVisible(db: Db, orgId: string, eventId: string, userId: string, role: string): Promise<void> {
  if (!(await eventCovered(db, orgId, eventId, userId, role))) throw notFound();
}

/** The order visible to `userId` with the relationship: buyer, member who covers the order's event (owner sees all), or null. */
export async function visibleOrder(db: Db, orderId: string, userId: string) {
  if (!ORD_ID_RE.test(orderId)) return null;
  const { rows } = await db.query(
    `SELECT ${ORDER_COLS}, (o.user_id = $2) AS is_buyer,
            (SELECT m.role FROM memberships m WHERE m.org_id = o.org_id AND m.user_id = $2) AS role,
            ((SELECT m.role FROM memberships m WHERE m.org_id = o.org_id AND m.user_id = $2) = 'owner'
              OR ${coveredEventSql('ev', 'o.org_id', '$2')}) AS covered
       FROM orders o JOIN events ev ON ev.id = o.event_id WHERE o.id = $1`,
    [orderId, userId],
  );
  const r = rows[0];
  if (!r || (!r.is_buyer && (!r.role || !r.covered))) return null;
  return r;
}

export async function orderWithItems(db: Db, row: any) {
  const items = (await itemsOf(db, [row.id])).get(row.id) ?? [];
  return toOrder(row, items);
}

export async function getOrderBody(db: Db, row: any, viewer?: Viewer) {
  return { order: await orderWithItems(db, row), tickets: await ticketsOf(db, row.id, viewer) };
}

/** `restrictedFor`: a non-owner org caller; the org list then holds only orders of events the caller covers. */
export async function listOrders(db: Db, where: 'user_id' | 'org_id', ownerId: string, afterSeq: number | null, limitPlus1: number, restrictedFor?: string) {
  const col = where === 'user_id' ? 'o.user_id' : 'o.org_id';
  const { rows } = restrictedFor
    ? await db.query(
        `SELECT ${ORDER_COLS}, o.seq FROM orders o JOIN events ev ON ev.id = o.event_id
          WHERE ${col} = $1 AND ($2::bigint IS NULL OR o.seq > $2) AND ${coveredEventSql('ev', '$1', '$4')} ORDER BY o.seq LIMIT $3`,
        [ownerId, afterSeq, limitPlus1, restrictedFor],
      )
    : await db.query(
        `SELECT ${ORDER_COLS}, o.seq FROM orders o WHERE ${col} = $1 AND ($2::bigint IS NULL OR o.seq > $2) ORDER BY o.seq LIMIT $3`,
        [ownerId, afterSeq, limitPlus1],
      );
  const items = await itemsOf(db, rows.map((r: any) => r.id));
  return rows.map((r: any) => ({ seq: r.seq as number, order: toOrder(r, items.get(r.id) ?? []) }));
}

export async function listMyTickets(db: Db, userId: string, afterSeq: number | null, limitPlus1: number) {
  const { rows } = await db.query(
    `SELECT t.seq, t.id, t.order_id, t.event_id, t.ticket_type_id, tt.name AS ticket_type_name, t.holder_email, t.holder_name, t.code,
            t.status, t.price_cents, t.transfer_count, t.price_paid_cents, t.fee_cents, t.tax_cents, t.refunded_cents, t.seat, t.checked_in_at, t.created_at
       FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id
      WHERE t.holder_email_lc = (SELECT lower(email) FROM users WHERE id = $1) AND ($2::bigint IS NULL OR t.seq > $2)
      ORDER BY t.seq LIMIT $3`,
    [userId, afterSeq, limitPlus1],
  );
  return rows.map((r: any) => ({ seq: r.seq as number, ticket: toTicket(r) }));
}
