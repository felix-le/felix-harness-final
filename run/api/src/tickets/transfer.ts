// Ticket transfer and holder read (twist 2, I37). Only the ticket row is locked; the event is read plainly,
// so a transfer cannot deadlock with refund (order, then tickets ascending) or event cancel.
import { Type } from '@sinclair/typebox';
import type { Tx } from '../db.js';
import { conflict, notFound, validation } from '../errors.js';
import { check } from '../validate.js';
import { emit } from '../outbox-stub.js';
import { newCode, serializeTicket, toTicket, TICKET_COLS, TICKET_FROM } from '../orders/tickets.js';

export const TKT_ID_RE = /^tkt_[A-Za-z0-9_-]{22}$/;
const EMAIL_RE = /^[^\s@,;"<>()[\]\\]+@[^\s@,;"<>()[\]\\]+\.[^\s@,;"<>()[\]\\]+$/;
const Body = Type.Object({ to_email: Type.String({ maxLength: 254 }) });

export type Caller = { id: string; email: string };

async function readTicket(tx: Tx, id: string) {
  const { rows } = await tx.query(`SELECT ${TICKET_COLS} ${TICKET_FROM} WHERE t.id = $1`, [id]);
  return rows[0];
}

/** Holder-only read: anyone else (including the buyer after a transfer) gets 404. */
export async function getHeldTicket(tx: Tx, caller: Caller, ticketId: string) {
  if (!TKT_ID_RE.test(ticketId)) throw notFound();
  const { rows } = await tx.query(`SELECT ${TICKET_COLS} ${TICKET_FROM} WHERE t.id = $1 AND t.holder_email_lc = $2`, [ticketId, caller.email.toLowerCase()]);
  if (!rows[0]) throw notFound();
  return { ticket: serializeTicket(rows[0], { emailLc: caller.email.toLowerCase() }) };
}

/** Check order: 404 (not holder / unknown) -> 400 (to_email) -> 409 ticket_void, ticket_checked_in, transfer_closed, transfer_limit_reached. */
export async function transferTicket(tx: Tx, caller: Caller, ticketId: string, rawBody: unknown) {
  if (!TKT_ID_RE.test(ticketId)) throw notFound();
  const me = caller.email.toLowerCase();
  // Row lock on the ticket, holder predicate included: after waiting, a loser re-evaluates it and sees no row (404).
  const locked = await tx.query(`SELECT id FROM tickets WHERE id = $1 AND holder_email_lc = $2 FOR UPDATE`, [ticketId, me]);
  if (!locked.rows[0]) throw notFound();
  const { to_email } = check(Body, rawBody);
  const to = to_email.trim();
  if (!EMAIL_RE.test(to) || to.length > 254 || to.toLowerCase() === me) throw validation('to_email must be a valid email different from the holder');
  const toLc = to.toLowerCase();
  const upd = await tx.query(
    `UPDATE tickets t SET holder_email = $3, holder_email_lc = $3, code = $4, transfer_count = transfer_count + 1
      WHERE t.id = $1 AND t.status = 'valid' AND t.holder_email_lc = $2 AND t.transfer_count < 3
        AND EXISTS (SELECT 1 FROM events e WHERE e.id = t.event_id AND e.status = 'published' AND e.starts_at > clock_timestamp())
      RETURNING t.id`,
    [ticketId, me, toLc, newCode()],
  );
  if (!upd.rows[0]) {
    const d = await tx.query(
      `SELECT t.status, t.transfer_count, (e.status = 'published' AND e.starts_at > clock_timestamp()) AS open
         FROM tickets t JOIN events e ON e.id = t.event_id WHERE t.id = $1`,
      [ticketId],
    );
    const r = d.rows[0];
    if (!r) throw notFound();
    if (r.status === 'void') throw conflict('Ticket is void', 'ticket_void');
    if (r.status === 'checked_in') throw conflict('Ticket already checked in', 'ticket_checked_in');
    if (!r.open) throw conflict('Transfers are closed for this event', 'transfer_closed');
    throw conflict('Transfer limit reached', 'transfer_limit_reached');
  }
  // The caller was the holder a moment ago and is not any more: the response never carries the new code.
  const row = await readTicket(tx, ticketId);
  const org = await tx.query(`SELECT org_id FROM events WHERE id = $1`, [row.event_id]);
  // Same transaction as the UPDATE (outbox); strip() in the outbox removes `code`.
  await emit(tx, org.rows[0].org_id, 'ticket.transferred', { ticket: toTicket(row), from_email: me, to_email: toLc }, row.event_id);
  return { ticket: serializeTicket(row, { emailLc: me }) };
}
