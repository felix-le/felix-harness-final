// Promo redemption core (twist 2, J23). Lock order (T2.4): event -> ticket types ascending -> promo rows ascending -> orders.
// I33: the cap is one conditional UPDATE. I34: the partial unique index promo_redemptions_live_user.
import type { Tx } from '../db.js';
import { AppError, conflict } from '../errors.js';
import { newId } from '../ids.js';

export const PROMO_ID_RE = /^prm_[A-Za-z0-9_-]{22}$/;
const CODE_RE = /^[A-Z0-9-]{4,32}$/;
export const invalidPromo = () => new AppError(400, 'invalid_promo_code', 'Promo code is not valid for this order');

export type Promo = {
  id: string; discount_type: 'percent' | 'amount'; discount_value: number; ticket_type_ids: string[];
};

/** D74: undefined/null = absent; non-string -> `bad`; trimmed + upper-cased; malformed -> invalid_promo_code. */
export function normalizeCode(raw: unknown): { code: string | null; bad: boolean } {
  if (raw === undefined || raw === null) return { code: null, bad: false };
  if (typeof raw !== 'string') return { code: null, bad: true };
  const c = raw.trim().toUpperCase();
  if (!CODE_RE.test(c)) throw invalidPromo();
  return { code: c, bad: false };
}

/** Lock promo rows in ascending id order. */
export async function lockPromos(tx: Tx, ids: string[]): Promise<void> {
  if (ids.length) await tx.query(`SELECT id FROM promo_codes WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [[...new Set(ids)].sort()]);
}

/**
 * Release live redemptions whose order is dead: cancelled, expired, or still pending past expires_at (D76).
 * Never releases a paid, partially refunded or refunded order. Call with the promo rows locked.
 */
export async function releaseDead(tx: Tx, promoIds: string[]): Promise<void> {
  if (!promoIds.length) return;
  await tx.query(
    `WITH rel AS (
       UPDATE promo_redemptions pr SET released_at = clock_timestamp()
         FROM orders o
        WHERE o.id = pr.order_id AND pr.promo_id = ANY($1::text[]) AND pr.released_at IS NULL
          AND (o.status IN ('cancelled', 'expired') OR (o.status = 'pending' AND o.expires_at <= clock_timestamp()))
        RETURNING pr.promo_id),
     agg AS (SELECT promo_id, count(*)::bigint AS n FROM rel GROUP BY promo_id)
     UPDATE promo_codes p SET redemptions = p.redemptions - agg.n FROM agg WHERE p.id = agg.promo_id`,
    [promoIds],
  );
}

/** Promo ids whose live redemption sits on a pending order past its deadline on these ticket types (for expireDue). */
export async function stalePromoIds(tx: Tx, ticketTypeIds: string[]): Promise<string[]> {
  const { rows } = await tx.query(
    `SELECT DISTINCT pr.promo_id FROM promo_redemptions pr JOIN orders o ON o.id = pr.order_id
      WHERE pr.released_at IS NULL AND o.status = 'pending' AND o.expires_at <= clock_timestamp()
        AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.ticket_type_id = ANY($1::text[]))`,
    [ticketTypeIds],
  );
  return rows.map((r: any) => r.promo_id as string);
}

/** Before the ticket type locks: the promo of this code for this event, validated; 400 invalid_promo_code (D72). */
export async function findPromo(tx: Tx, eventId: string, code: string, ticketTypeIds: string[]): Promise<Promo> {
  const { rows } = await tx.query(
    `SELECT id, discount_type, discount_value, ticket_type_ids FROM promo_codes
      WHERE event_id = $1 AND code_lc = lower($2) AND active
        AND (starts_at IS NULL OR starts_at <= clock_timestamp()) AND (ends_at IS NULL OR ends_at > clock_timestamp())
        AND (cardinality(ticket_type_ids) = 0 OR ticket_type_ids && $3::text[])`,
    [eventId, code, ticketTypeIds],
  );
  if (!rows[0]) throw invalidPromo();
  return { id: rows[0].id, discount_type: rows[0].discount_type, discount_value: Number(rows[0].discount_value), ticket_type_ids: rows[0].ticket_type_ids };
}

/**
 * After sales_closed: already_used (D73) before exhausted, then I33 conditional UPDATE. Returns the unit discount per
 * ticket type. The redemption row is written by `recordRedemption` once the order row exists.
 */
export async function redeem(
  tx: Tx, promo: Promo, userId: string, eventId: string, lines: { ticket_type_id: string; price: number }[],
): Promise<Map<string, number>> {
  const used = await tx.query(`SELECT 1 FROM promo_redemptions WHERE promo_id = $1 AND user_id = $2 AND released_at IS NULL`, [promo.id, userId]);
  if (used.rowCount) throw conflict('Promo code already used', 'promo_code_already_used');
  const upd = await tx.query(
    `UPDATE promo_codes SET redemptions = redemptions + 1
      WHERE id = $1 AND active AND (starts_at IS NULL OR starts_at <= clock_timestamp()) AND (ends_at IS NULL OR ends_at > clock_timestamp())
        AND (max_redemptions IS NULL OR redemptions < max_redemptions) RETURNING id`,
    [promo.id],
  );
  if (!upd.rowCount) {
    const cur = await tx.query(
      `SELECT (active AND (starts_at IS NULL OR starts_at <= clock_timestamp()) AND (ends_at IS NULL OR ends_at > clock_timestamp())) AS usable FROM promo_codes WHERE id = $1 AND event_id = $2`,
      [promo.id, eventId],
    );
    if (!cur.rows[0]?.usable) throw invalidPromo();
    throw conflict('Promo code exhausted', 'promo_code_exhausted');
  }
  const out = new Map<string, number>();
  for (const l of lines) {
    if (promo.ticket_type_ids.length && !promo.ticket_type_ids.includes(l.ticket_type_id)) continue;
    out.set(l.ticket_type_id, promo.discount_type === 'percent' ? Math.floor((l.price * promo.discount_value) / 100) : Math.min(promo.discount_value, l.price));
  }
  return out;
}

/** The order row exists: link it and write the live redemption (23505 on the partial unique index = already_used). */
export async function recordRedemption(tx: Tx, promoId: string, orderId: string, userId: string): Promise<void> {
  await tx.query(`UPDATE orders SET promo_id = $2 WHERE id = $1`, [orderId, promoId]);
  await tx.query(`INSERT INTO promo_redemptions (id, promo_id, order_id, user_id) VALUES ($1, $2, $3, $4)`, [newId('prd'), promoId, orderId, userId]);
}
