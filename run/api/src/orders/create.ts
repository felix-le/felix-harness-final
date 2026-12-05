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
import { findPromo, normalizeCode, recordRedemption } from '../promo/redeem.js';
import { insertPricedOrder, priceLines, reserveSeats, resolvePromo } from './pricing.js';

export const OrderBody = Type.Object({
  items: Type.Array(
    Type.Object({ ticket_type_id: Type.String({ maxLength: 64 }), quantity: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }) }),
    { minItems: 1, maxItems: 100 },
  ),
  promo_code: Type.Optional(Type.Unknown()),
});

export type CreateResult = { status: number; body: any };

/**
 * Order create, inside the caller's transaction. Check order (CONTRACT, single source):
 * 404 event -> 400 (key, items, tt of another event, max_per_order, promo format) -> idempotency -> 400 invalid_promo_code -> 409 sales_closed
 * -> 409 promo_code_already_used -> 409 promo_code_exhausted -> 409 sold_out (D72, D73).
 * Lock order (G1 C-4): event row FOR SHARE, idempotency advisory lock, ticket types FOR UPDATE ascending id.
 */
export async function createOrder(tx: Tx, userId: string, eventId: string, keyHeader: unknown, rawBody: unknown): Promise<CreateResult> {
  const ev = EVT_ID_RE.test(eventId)
    ? (await tx.query(`SELECT id, org_id, starts_at, tax_rate_bps FROM events WHERE id = $1 AND status = 'published' FOR SHARE`, [eventId])).rows[0]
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

  const promoIn = normalizeCode(body.promo_code);
  if (promoIn.bad) throw validation('promo_code must be a string');
  const hash = idem.hashOf(eventId, merged, promoIn.code);
  await idem.lockKey(tx, userId, 'order', key);
  const prior = await idem.lookup(tx, userId, 'order', key, hash);
  if (prior === 'conflict') throw conflict('Idempotency-Key reused with a different request', 'idempotency_conflict');
  if (prior) return prior;

  const promo = promoIn.code ? await findPromo(tx, eventId, promoIn.code, ids) : null;

  // Ticket types locked in ascending id, then the promo row (T2.4); expire stale holds under the locks, then read the counts.
  await tx.query(`SELECT id FROM ticket_types WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [ids]);
  await expireDue(tx, ids, promo ? [promo.id] : []);
  const { rows: tts } = await tx.query(
    `SELECT t.id, t.name, t.price_cents, t.fee_cents, t.quantity, t.sold_qty,
            ((t.sales_start IS NOT NULL AND clock_timestamp() < t.sales_start)
              OR (t.sales_end IS NOT NULL AND clock_timestamp() >= t.sales_end)
              OR clock_timestamp() >= $3::timestamptz) AS closed,
            COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                       WHERE oi.ticket_type_id = t.id AND o.status = 'pending' AND o.expires_at > clock_timestamp()), 0)::bigint AS held
       FROM ticket_types t WHERE t.id = ANY($1::text[]) AND t.event_id = $2 ORDER BY t.id`,
    [ids, eventId, ev.starts_at],
  );
  if (tts.some((t: any) => t.closed)) throw conflict('Sales are closed', 'sales_closed');
  // C2 hooks: promo (J23) runs after sales_closed and before sold_out; seats (J24a) after it.
  const hookCtx = {
    userId, eventId, lines: [...merged].map(([ticket_type_id, quantity]) => ({ ticket_type_id, quantity })), body,
    promo, prices: new Map<string, number>(tts.map((t: any) => [t.id as string, Number(t.price_cents)])),
  };
  const discounts = await resolvePromo(tx, hookCtx);
  for (const t of tts) if (merged.get(t.id)! > t.quantity - t.sold_qty - t.held) throw conflict('Not enough tickets left', 'sold_out');
  await reserveSeats(tx, hookCtx);

  const u = (await tx.query(`SELECT email, name FROM users WHERE id = $1`, [userId])).rows[0];
  const priced = priceLines(
    tts.map((t: any) => ({ ticket_type_id: t.id, name: t.name, quantity: merged.get(t.id)!, unit_price_cents: Number(t.price_cents), fee_cents: Number(t.fee_cents), discount_unit_cents: discounts.get(t.id) ?? 0 })),
    Number(ev.tax_rate_bps),
  );
  const lines = priced.lines;
  const orderId = newId('ord');
  const free = priced.total === 0;
  await insertPricedOrder(tx, { id: orderId, userId, eventId, orgId: ev.org_id, free, holdSeconds: config.orderHoldSeconds, source: 'purchase', priced });
  if (promo) await recordRedemption(tx, promo.id, orderId, userId);
  const tickets = free ? await issueTickets(tx, orderId, eventId, u, lines) : [];
  const { rows } = await tx.query(`SELECT ${ORDER_COLS} FROM orders o WHERE o.id = $1`, [orderId]);
  const order = toOrder(rows[0], lines);
  const out = { order, tickets };
  if (free) await emit(tx, ev.org_id, 'order.paid', { order, tickets: tickets.map(({ code: _c, ...t }: any) => t) }, eventId);
  await idem.store(tx, userId, 'order', key, hash, 201, out);
  return { status: 201, body: out };
}
