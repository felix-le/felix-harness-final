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
import { insertPricedOrder, priceLines, resolvePromo } from './pricing.js';
import { reserveSeats, resolveLabels, saveOrderSeats } from '../seats/seats.js';

export const OrderBody = Type.Object({
  items: Type.Array(
    Type.Object({
      ticket_type_id: Type.String({ maxLength: 64 }),
      quantity: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
      seats: Type.Optional(Type.Array(Type.String({ maxLength: 64 }), { minItems: 1, maxItems: 5000 })),
    }),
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
  const qtys = new Map<string, number>();
  const seatReq = new Map<string, string[]>(); // lower-cased labels in request order, merged by ticket type
  for (const l of body.items) {
    if (!TT_ID_RE.test(l.ticket_type_id)) throw validation('Unknown ticket type');
    if ((l.quantity === undefined) === (l.seats === undefined)) throw validation('A line needs either quantity or seats');
    if (l.seats) seatReq.set(l.ticket_type_id, [...(seatReq.get(l.ticket_type_id) ?? []), ...l.seats.map((s) => s.toLowerCase())]);
    else qtys.set(l.ticket_type_id, (qtys.get(l.ticket_type_id) ?? 0) + l.quantity!);
  }
  const ids = [...new Set([...qtys.keys(), ...seatReq.keys()])].sort();
  const pre = await tx.query(`SELECT id, max_per_order, seated FROM ticket_types WHERE id = ANY($1::text[]) AND event_id = $2`, [ids, eventId]);
  if (pre.rowCount !== ids.length) throw validation('Ticket type does not belong to this event');
  // seated types take seats, unseated types take quantity (400 either way); a seat twice in one order is 400
  const seatedIds = new Set<string>(pre.rows.filter((r: any) => r.seated).map((r: any) => r.id as string));
  for (const id of qtys.keys()) if (seatedIds.has(id)) throw validation('Seated ticket types are ordered by seats');
  for (const [id, labels] of seatReq) {
    if (!seatedIds.has(id)) throw validation('Seats are not valid for this ticket type');
    if (new Set(labels).size !== labels.length) throw validation('Duplicate seat in order');
  }
  const merged = new Map<string, number>();
  for (const id of ids) merged.set(id, seatedIds.has(id) ? seatReq.get(id)!.length : qtys.get(id)!);
  for (const r of pre.rows)
    if (merged.get(r.id)! > r.max_per_order) throw new AppError(400, 'max_per_order_exceeded', 'Quantity exceeds max_per_order');
  const canon = new Map<string, string[]>(); // seats as created, in request order
  for (const [id, labels] of seatReq) {
    const m = await resolveLabels(tx, id, labels);
    canon.set(id, labels.map((l) => m.get(l)!));
  }

  const promoIn = normalizeCode(body.promo_code);
  if (promoIn.bad) throw validation('promo_code must be a string');
  const hash = idem.hashOf(eventId, merged, seatReq, promoIn.code);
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
  const orderId = newId('ord');
  const hookCtx = {
    userId, eventId, lines: [...merged].map(([ticket_type_id, quantity]) => ({ ticket_type_id, quantity })), body,
    promo, prices: new Map<string, number>(tts.map((t: any) => [t.id as string, Number(t.price_cents)])),
  };
  const discounts = await resolvePromo(tx, hookCtx);
  // seated lines are decided by the seat UPDATE below (seat_unavailable), never by the count
  for (const t of tts) if (!seatedIds.has(t.id) && merged.get(t.id)! > t.quantity - t.sold_qty - t.held) throw conflict('Not enough tickets left', 'sold_out');
  await reserveSeats(tx, orderId, seatReq);

  const u = (await tx.query(`SELECT email, name FROM users WHERE id = $1`, [userId])).rows[0];
  const priced = priceLines(
    tts.map((t: any) => ({ ticket_type_id: t.id, name: t.name, quantity: merged.get(t.id)!, unit_price_cents: Number(t.price_cents), fee_cents: Number(t.fee_cents), discount_unit_cents: discounts.get(t.id) ?? 0 })),
    Number(ev.tax_rate_bps),
  );
  const lines = priced.lines.map((l) => ({ ...l, seats: canon.get(l.ticket_type_id) ?? null }));
  const free = priced.total === 0;
  await insertPricedOrder(tx, { id: orderId, userId, eventId, orgId: ev.org_id, free, holdSeconds: config.orderHoldSeconds, source: 'purchase', priced });
  await saveOrderSeats(tx, orderId, canon);
  if (promo) await recordRedemption(tx, promo.id, orderId, userId);
  const tickets = free ? await issueTickets(tx, orderId, eventId, u, lines) : [];
  const { rows } = await tx.query(`SELECT ${ORDER_COLS} FROM orders o WHERE o.id = $1`, [orderId]);
  const order = toOrder(rows[0], lines);
  const out = { order, tickets };
  if (free) await emit(tx, ev.org_id, 'order.paid', { order, tickets: tickets.map(({ code: _c, ...t }: any) => t) }, eventId);
  await idem.store(tx, userId, 'order', key, hash, 201, out);
  return { status: 201, body: out };
}
