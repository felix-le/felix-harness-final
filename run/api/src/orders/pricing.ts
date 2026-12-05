// Pricing core (twist 2). Integers only. Per ticket: paid = price - discount, fee = ticket type fee,
// tax = floor(((paid + fee) * bps + 5000) / 10000) (half-up, I38). Max (1e8 + 1e8) * 2500 = 5e11 < 2^53.
import type { Tx } from '../db.js';

export const taxOf = (paidPlusFee: number, bps: number): number => Math.floor((paidPlusFee * bps + 5000) / 10000);

export type PriceInput = { ticket_type_id: string; name: string; quantity: number; unit_price_cents: number; fee_cents: number; discount_unit_cents?: number };
export type PricedLine = {
  ticket_type_id: string;
  name: string;
  quantity: number;
  unit_price_cents: number;
  paid_unit_cents: number;
  fee_unit_cents: number;
  tax_unit_cents: number;
};
export type Priced = { lines: PricedLine[]; subtotal: number; discount: number; fees: number; tax: number; total: number };

export function priceLines(inputs: PriceInput[], taxBps: number): Priced {
  let subtotal = 0, discount = 0, fees = 0, tax = 0;
  const lines = inputs.map((i) => {
    const d = Math.min(i.discount_unit_cents ?? 0, i.unit_price_cents);
    const paid = i.unit_price_cents - d;
    const t = taxOf(paid + i.fee_cents, taxBps);
    subtotal += i.quantity * i.unit_price_cents;
    discount += i.quantity * d;
    fees += i.quantity * i.fee_cents;
    tax += i.quantity * t;
    return { ticket_type_id: i.ticket_type_id, name: i.name, quantity: i.quantity, unit_price_cents: i.unit_price_cents, paid_unit_cents: paid, fee_unit_cents: i.fee_cents, tax_unit_cents: t };
  });
  return { lines, subtotal, discount, fees, tax, total: subtotal - discount + fees + tax };
}

/** Insert the order row and its items with the frozen amounts (shared by order create and waitlist promotion). */
export async function insertPricedOrder(
  tx: Tx,
  o: { id: string; userId: string; eventId: string; orgId: string; free: boolean; holdSeconds: number; source: 'purchase' | 'waitlist'; priced: Priced },
): Promise<void> {
  const p = o.priced;
  await tx.query(
    `INSERT INTO orders (id, user_id, event_id, org_id, status, total_cents, subtotal_cents, discount_cents, fees_cents, tax_cents, expires_at, paid_at, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, clock_timestamp() + make_interval(secs => $11), CASE WHEN $5 = 'paid' THEN clock_timestamp() END, $12)`,
    [o.id, o.userId, o.eventId, o.orgId, o.free ? 'paid' : 'pending', p.total, p.subtotal, p.discount, p.fees, p.tax, o.holdSeconds, o.source],
  );
  await tx.query(
    `INSERT INTO order_items (order_id, ticket_type_id, quantity, unit_price_cents, paid_unit_cents, fee_unit_cents, tax_unit_cents)
     SELECT $1, u.tt, u.q, u.p, u.pd, u.f, u.t FROM unnest($2::text[], $3::int[], $4::bigint[], $5::bigint[], $6::bigint[], $7::bigint[]) AS u(tt, q, p, pd, f, t)`,
    [o.id, p.lines.map((l) => l.ticket_type_id), p.lines.map((l) => l.quantity), p.lines.map((l) => l.unit_price_cents), p.lines.map((l) => l.paid_unit_cents), p.lines.map((l) => l.fee_unit_cents), p.lines.map((l) => l.tax_unit_cents)],
  );
}

// Hooks run in the caller's transaction, at the C2 position (after idempotency and the ticket type locks). J24a fills reserveSeats.
import { redeem, type Promo } from '../promo/redeem.js';
export type HookCtx = {
  userId: string; eventId: string; lines: { ticket_type_id: string; quantity: number }[]; body: unknown;
  promo?: Promo | null; prices?: Map<string, number>;
};

/** J23: redeem the promo found before the locks (already_used, then exhausted, I33); returns the per-unit discount per ticket type (cents). */
export async function resolvePromo(tx: Tx, ctx: HookCtx): Promise<Map<string, number>> {
  if (!ctx.promo) return new Map();
  return redeem(tx, ctx.promo, ctx.userId, ctx.eventId, ctx.lines.map((l) => ({ ticket_type_id: l.ticket_type_id, price: ctx.prices!.get(l.ticket_type_id)! })));
}

/** J24a: hold the seats of seated lines. */
export async function reserveSeats(_tx: Tx, _ctx: HookCtx): Promise<void> {}
