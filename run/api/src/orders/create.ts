import { Type } from '@sinclair/typebox';
import type { Tx } from '../db.js';
import { config } from '../config.js';
import { conflict, notFound, validation, AppError } from '../errors.js';
import { newId } from '../ids.js';
import { emit } from '../outbox-stub.js';
import { EVT_ID_RE, TT_ID_RE } from '../inventory.js';
import { check } from '../validate.js';
import { expireDue } from './expiry.js';
import * as idem from './idempotency.js';
import { ORDER_COLS, issueTickets, toOrder } from './tickets.js';

export const OrderBody = Type.Object({
  items: Type.Array(
    Type.Object({ ticket_type_id: Type.String({ maxLength: 64 }), quantity: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }) }),
    { minItems: 1, maxItems: 100 },
  ),
});

export type CreateResult = { status: number; body: any };

/**
 * Order create, inside the caller's transaction. Check order (CONTRACT, single source):
 * 404 event -> 400 (key, items, tt of another event, max_per_order) -> idempotency -> 409 sales_closed -> 409 sold_out.
 * Lock order (G1 C-4): event row FOR SHARE, idempotency advisory lock, ticket types FOR UPDATE ascending id.
 */
export async function createOrder(tx: Tx, userId: string, eventId: string, keyHeader: unknown, rawBody: unknown): Promise<CreateResult> {
  const ev = EVT_ID_RE.test(eventId)
    ? (await tx.query(`SELECT id, org_id, starts_at FROM events WHERE id = $1 AND status = 'published' FOR SHARE`, [eventId])).rows[0]
    : undefined;
  if (!ev) throw notFound();

  const key = idem.parseKey(keyHeader);
  const body = check(OrderBody, rawBody);
  const merged = new Map<string, number>();
  for (const l of body.items) {
    if (!TT_ID_RE.test(l.ticket_type_id)) throw validation('Unknown ticket type');
    merged.set(l.ticket_type_id, (merged.get(l.ticket_type_id) ?? 0) + l.quantity);
  }
  const ids = [...merged.keys()].sort();
  const pre = await tx.query(`SELECT id, max_per_order FROM ticket_types WHERE id = ANY($1::text[]) AND event_id = $2`, [ids, eventId]);
  if (pre.rowCount !== ids.length) throw validation('Ticket type does not belong to this event');
  for (const r of pre.rows)
    if (merged.get(r.id)! > r.max_per_order) throw new AppError(400, 'max_per_order_exceeded', 'Quantity exceeds max_per_order');

  const hash = idem.hashOf(eventId, merged);
  await idem.lockKey(tx, userId, 'order', key);
  const prior = await idem.lookup(tx, userId, 'order', key, hash);
  if (prior === 'conflict') throw conflict('Idempotency-Key reused with a different request', 'idempotency_conflict');
  if (prior) return prior;

  // Ticket types locked in ascending id; expire stale holds under the lock, then read the counts.
  await tx.query(`SELECT id FROM ticket_types WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [ids]);
  await expireDue(tx, ids);
  const { rows: tts } = await tx.query(
    `SELECT t.id, t.name, t.price_cents, t.quantity, t.sold_qty,
            ((t.sales_start IS NOT NULL AND clock_timestamp() < t.sales_start)
              OR (t.sales_end IS NOT NULL AND clock_timestamp() >= t.sales_end)
              OR clock_timestamp() >= $3::timestamptz) AS closed,
            COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                       WHERE oi.ticket_type_id = t.id AND o.status = 'pending' AND o.expires_at > clock_timestamp()), 0)::bigint AS held
       FROM ticket_types t WHERE t.id = ANY($1::text[]) AND t.event_id = $2 ORDER BY t.id`,
    [ids, eventId, ev.starts_at],
  );
  if (tts.some((t: any) => t.closed)) throw conflict('Sales are closed', 'sales_closed');
  for (const t of tts) if (merged.get(t.id)! > t.quantity - t.sold_qty - t.held) throw conflict('Not enough tickets left', 'sold_out');

  const u = (await tx.query(`SELECT email, name FROM users WHERE id = $1`, [userId])).rows[0];
  const lines = tts.map((t: any) => ({ ticket_type_id: t.id, name: t.name, quantity: merged.get(t.id)!, unit_price_cents: t.price_cents }));
  const total = lines.reduce((s, l) => s + l.quantity * l.unit_price_cents, 0);
  const orderId = newId('ord');
  const free = total === 0;
  await tx.query(
    `INSERT INTO orders (id, user_id, event_id, org_id, status, total_cents, expires_at, paid_at)
     VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + make_interval(secs => $7), CASE WHEN $5 = 'paid' THEN clock_timestamp() END)`,
    [orderId, userId, eventId, ev.org_id, free ? 'paid' : 'pending', total, config.orderHoldSeconds],
  );
  await tx.query(
    `INSERT INTO order_items (order_id, ticket_type_id, quantity, unit_price_cents)
     SELECT $1, u.tt, u.q, u.p FROM unnest($2::text[], $3::int[], $4::bigint[]) AS u(tt, q, p)`,
    [orderId, lines.map((l) => l.ticket_type_id), lines.map((l) => l.quantity), lines.map((l) => l.unit_price_cents)],
  );
  const tickets = free ? await issueTickets(tx, orderId, eventId, u, lines) : [];
  const { rows } = await tx.query(`SELECT ${ORDER_COLS} FROM orders o WHERE o.id = $1`, [orderId]);
  const order = toOrder(rows[0], lines);
  const out = { order, tickets };
  if (free) await emit(tx, ev.org_id, 'order.paid', { order, tickets: tickets.map(({ code: _c, ...t }: any) => t) }, eventId);
  await idem.store(tx, userId, 'order', key, hash, 201, out);
  return { status: 201, body: out };
}
