// Order and ticket shapes, ticket issue. Money and counts are integers (BIGINT parsed to number).
import { randomBytes } from 'node:crypto';
import type { Tx } from '../db.js';
import { newId } from '../ids.js';
import { sellSeats } from '../seats/seats.js';

export const ORDER_COLS = `o.id, o.user_id, o.event_id, o.org_id, o.total_cents, o.subtotal_cents, o.discount_cents, o.fees_cents, o.tax_cents, o.expires_at, o.card_last4, o.paid_at, o.created_at,
  (CASE WHEN o.status = 'pending' AND o.expires_at <= clock_timestamp() THEN 'expired' ELSE o.status END) AS status`;

export const toOrder = (r: any, items: any[]) => ({
  id: r.id,
  event_id: r.event_id,
  user_id: r.user_id,
  status: r.status,
  subtotal_cents: r.subtotal_cents,
  discount_cents: r.discount_cents,
  fees_cents: r.fees_cents,
  tax_cents: r.tax_cents,
  total_cents: r.total_cents,
  items: items.map((i) => ({ ticket_type_id: i.ticket_type_id, quantity: i.quantity, unit_price_cents: i.unit_price_cents, ...(i.seats ? { seats: i.seats } : {}) })),
  expires_at: r.expires_at.toISOString(),
  card_last4: r.card_last4 ?? null,
  created_at: r.created_at.toISOString(),
  paid_at: r.paid_at ? r.paid_at.toISOString() : null,
});

export const toTicket = (r: any) => ({
  id: r.id,
  order_id: r.order_id ?? null,
  event_id: r.event_id,
  ticket_type_id: r.ticket_type_id,
  ticket_type_name: r.ticket_type_name,
  holder_email: r.holder_email,
  holder_name: r.holder_name,
  seat: r.seat ?? null,
  code: r.code,
  status: r.status,
  price_cents: r.price_cents,
  price_paid_cents: r.price_paid_cents,
  fee_cents: r.fee_cents,
  tax_cents: r.tax_cents,
  refunded_cents: r.refunded_cents ?? null,
  transfer_count: r.transfer_count ?? 0,
  checked_in_at: r.checked_in_at ? r.checked_in_at.toISOString() : null,
  created_at: r.created_at.toISOString(),
});

export type Viewer = { emailLc?: string; staff?: boolean };

/** Viewer rule (twist 2 C5a): `code` only for the current holder (email, case-insensitive) and org owner/staff. */
export const serializeTicket = (r: any, viewer: Viewer) => {
  const t = toTicket(r);
  if (viewer.staff || (viewer.emailLc !== undefined && String(r.holder_email).toLowerCase() === viewer.emailLc)) return t;
  const { code: _c, ...rest } = t;
  return rest;
};

export const TICKET_COLS = `t.id, t.order_id, t.event_id, t.ticket_type_id, tt.name AS ticket_type_name, t.holder_email, t.holder_name,
  t.code, t.status, t.price_cents, t.price_paid_cents, t.fee_cents, t.tax_cents, t.refunded_cents, t.transfer_count, t.seat, t.checked_in_at, t.created_at`;
export const TICKET_FROM = `FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id`;

/** 192 random bits, base64url (I18). */
export const newCode = () => randomBytes(24).toString('base64url');

export type Holder = { email: string; name: string };
export type IssueLine = { ticket_type_id: string; name: string; quantity: number; unit_price_cents: number; paid_unit_cents: number; fee_unit_cents: number; tax_unit_cents: number; seats?: string[] | null };

/** Insert one ticket per unit (set-based, one statement) and bump sold_qty in the caller's transaction. */
export async function issueTickets(tx: Tx, orderId: string, eventId: string, holder: Holder, lines: IssueLine[]) {
  const ids: string[] = [], seats: (string | null)[] = [], tts: string[] = [], prices: number[] = [], paids: number[] = [], fees: number[] = [], taxes: number[] = [], codes: string[] = [];
  for (const l of lines)
    for (let i = 0; i < l.quantity; i++) {
      ids.push(newId('tkt'));
      seats.push(l.seats ? l.seats[i] : null);
      tts.push(l.ticket_type_id);
      prices.push(l.unit_price_cents);
      paids.push(l.paid_unit_cents);
      fees.push(l.fee_unit_cents);
      taxes.push(l.tax_unit_cents);
      codes.push(newCode());
    }
  const { rows } = await tx.query(
    `INSERT INTO tickets (id, order_id, event_id, ticket_type_id, holder_email, holder_email_lc, holder_name, code, price_cents, price_paid_cents, fee_cents, tax_cents, seat)
     SELECT u.id, $1, $2, u.tt, $3, lower($3), $4, u.code, u.price, u.paid, u.fee, u.tax, u.seat
       FROM unnest($5::text[], $6::text[], $7::text[], $8::bigint[], $9::bigint[], $10::bigint[], $11::bigint[], $12::text[]) AS u(id, tt, code, price, paid, fee, tax, seat)
     RETURNING id, order_id, event_id, ticket_type_id, holder_email, holder_name, code, status, price_cents, price_paid_cents, fee_cents, tax_cents, refunded_cents, transfer_count, checked_in_at, created_at, seq, seat`,
    [orderId, eventId, holder.email, holder.name, ids, tts, codes, prices, paids, fees, taxes, seats],
  );
  rows.sort((a: any, b: any) => a.seq - b.seq);
  const nameOf = new Map(lines.map((l) => [l.ticket_type_id, l.name]));
  for (const l of lines)
    await tx.query(`UPDATE ticket_types SET sold_qty = sold_qty + $2 WHERE id = $1`, [l.ticket_type_id, l.quantity]);
  if (lines.some((l) => l.seats)) await sellSeats(tx, orderId);
  return rows.map((r: any) => toTicket({ ...r, ticket_type_name: nameOf.get(r.ticket_type_id) }));
}
