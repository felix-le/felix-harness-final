import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import { withTx } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { parseBody } from '../validate.js';
import { EVT_ID_RE } from '../inventory.js';
import { emit } from '../outbox-stub.js';
import { toTicket } from '../orders/tickets.js';
import * as orgs from '../orgs/repo.js';
import { assertEventVisible } from '../orders/read.js';

const Body = Type.Object({ code: Type.String({ minLength: 1, maxLength: 128 }) });
const COLS = `t.id, t.order_id, t.event_id, t.ticket_type_id, tt.name AS ticket_type_name, t.holder_email, t.holder_name,
  t.code, t.seat, t.status, t.price_cents, t.transfer_count, t.price_paid_cents, t.fee_cents, t.tax_cents, t.refunded_cents, t.checked_in_at, t.created_at`;

export default async function checkin(app: FastifyInstance) {
  app.post('/api/orgs/:orgId/events/:eventId/check-in', { config: { auth: true } }, async (req) => {
    const { orgId, eventId } = req.params as { orgId: string; eventId: string };
    return withTx(async (tx) => {
      const me = orgs.isOrgId(orgId) && EVT_ID_RE.test(eventId) ? await orgs.getOrgFor(tx, orgId, req.user!.id) : null;
      if (!me) throw notFound();
      // Event row FOR SHARE first (lock order), so a cancel cascade and a check-in never interleave.
      const ev = await tx.query(`SELECT status FROM events WHERE id = $1 AND org_id = $2 FOR SHARE`, [eventId, orgId]);
      if (!ev.rows[0]) throw notFound();
      await assertEventVisible(tx, orgId, eventId, req.user!.id, me.role);
      const { code } = parseBody(req, Body);
      const found = await tx.query(`SELECT id, status FROM tickets WHERE code = $1 AND event_id = $2`, [code, eventId]);
      if (!found.rows[0]) throw notFound();
      if (ev.rows[0].status === 'cancelled') throw conflict('Ticket is void', 'ticket_void');
      // Contended (C2, I37): one conditional UPDATE decides the winner; the code predicate makes a transferred (old) code lose.
      const upd = await tx.query(
        `UPDATE tickets SET status = 'checked_in', checked_in_at = now() WHERE code = $1 AND event_id = $2 AND status = 'valid' RETURNING id`,
        [code, eventId],
      );
      if (!upd.rows[0]) {
        const cur = await tx.query(`SELECT status FROM tickets WHERE code = $1 AND event_id = $2`, [code, eventId]);
        if (!cur.rows[0]) throw notFound(); // the code was swapped by a transfer between the look-up and the UPDATE
        if (cur.rows[0].status === 'void') throw conflict('Ticket is void', 'ticket_void');
        throw conflict('Ticket already checked in', 'already_checked_in');
      }
      const { rows } = await tx.query(`SELECT ${COLS} FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id WHERE t.id = $1`, [upd.rows[0].id]);
      const ticket = toTicket(rows[0]);
      await emit(tx, orgId, 'ticket.checked_in', { ticket }, eventId);
      return { ticket };
    });
  });
}
