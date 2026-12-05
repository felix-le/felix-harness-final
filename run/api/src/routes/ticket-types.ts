import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import { withTx } from '../db.js';
import { conflict, notFound, validation } from '../errors.js';
import { newId } from '../ids.js';
import { parseBody } from '../validate.js';
import * as orgs from '../orgs/repo.js';
import { EVT_ID_RE, HELD_SQL, TT_COLS, TT_ID_RE, toTicketType } from '../inventory.js';
import { parseInstant } from '../time.js';
import { assertEventVisible } from '../orders/read.js';
import { checkCreateLabels, insertSeats } from '../seats/seats.js';

const auth = { config: { auth: true } };
type P = { orgId: string; eventId: string; ttId?: string };

const Time = Type.Union([Type.String({ maxLength: 40 }), Type.Null()]);
const CreateTT = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 200 }),
  price_cents: Type.Integer({ minimum: 0, maximum: 100000000 }),
  fee_cents: Type.Optional(Type.Integer({ minimum: 0, maximum: 100000000 })),
  quantity: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000000 })),
  seats: Type.Optional(Type.Array(Type.String({ maxLength: 64 }), { maxItems: 5001 })),
  max_per_order: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
  sales_start: Type.Optional(Time),
  sales_end: Type.Optional(Time),
});
const PatchTT = Type.Partial(CreateTT);

/** null/undefined stay null; anything else must be an ISO timestamp with Z or offset. */
function instant(v: string | null | undefined): Date | null {
  if (v === null || v === undefined) return null;
  const t = parseInstant(v);
  if (t === null) throw validation('Invalid timestamp');
  return new Date(t);
}
function window(start: Date | null, end: Date | null) {
  if (start && end && start.getTime() >= end.getTime()) throw validation('sales_start must be before sales_end');
}

/** Org membership (404), event of the org locked FOR UPDATE (404), then cancelled check is left to the caller (after 400). */
async function lockEvent(tx: any, orgId: string, eventId: string, userId: string) {
  const org = orgs.isOrgId(orgId) && EVT_ID_RE.test(eventId) ? await orgs.getOrgFor(tx, orgId, userId) : null;
  if (!org) throw notFound();
  const { rows } = await tx.query(`SELECT status FROM events WHERE id = $1 AND org_id = $2 FOR UPDATE`, [eventId, orgId]);
  if (!rows[0]) throw notFound();
  await assertEventVisible(tx, orgId, eventId, userId, org.role); // invisible -> 404 before 403 and 400
  return rows[0].status as string;
}

async function ttRow(tx: any, id: string) {
  const { rows } = await tx.query(`SELECT ${TT_COLS} FROM ticket_types t WHERE t.id = $1`, [id]);
  return rows[0];
}

export default async function ticketTypes(app: FastifyInstance) {
  app.post('/api/orgs/:orgId/events/:eventId/ticket-types', auth, async (req, reply) => {
    const { orgId, eventId } = req.params as P;
    const row = await withTx(async (tx) => {
      const status = await lockEvent(tx, orgId, eventId, req.user!.id);
      const b = parseBody(req, CreateTT);
      const start = instant(b.sales_start);
      const end = instant(b.sales_end);
      window(start, end);
      // seats XOR quantity (400 either way); a seated type's quantity is its seat count
      if ((b.seats === undefined) === (b.quantity === undefined)) throw validation('Send either seats or quantity');
      if (b.seats) checkCreateLabels(b.seats);
      if (status === 'cancelled') throw conflict('Event is cancelled', 'event_cancelled');
      const id = newId('tt');
      await tx.query(
        `INSERT INTO ticket_types (id, event_id, name, price_cents, quantity, max_per_order, sales_start, sales_end, fee_cents, seated)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, eventId, b.name, b.price_cents, b.seats ? b.seats.length : b.quantity, b.max_per_order ?? 10, start, end, b.fee_cents ?? 0, !!b.seats],
      );
      if (b.seats) await insertSeats(tx, id, b.seats);
      return ttRow(tx, id);
    });
    return reply.status(201).send({ ticket_type: toTicketType(row) });
  });

  app.patch('/api/orgs/:orgId/events/:eventId/ticket-types/:ttId', auth, async (req) => {
    const { orgId, eventId, ttId } = req.params as P;
    const row = await withTx(async (tx) => {
      const status = await lockEvent(tx, orgId, eventId, req.user!.id);
      // lock order: event row, then the ticket type row
      const lock = TT_ID_RE.test(ttId!)
        ? await tx.query(`SELECT id FROM ticket_types WHERE id = $1 AND event_id = $2 FOR UPDATE`, [ttId, eventId])
        : { rowCount: 0 };
      if (!lock.rowCount) throw notFound();
      const b = parseBody(req, PatchTT);
      const cur = await ttRow(tx, ttId!);
      // seats never change after create; quantity is fixed on a seated type
      if (b.seats !== undefined || (cur.seated && b.quantity !== undefined)) throw validation('Seats and quantity cannot be changed on a seated ticket type');
      const start = b.sales_start !== undefined ? instant(b.sales_start) : cur.sales_start;
      const end = b.sales_end !== undefined ? instant(b.sales_end) : cur.sales_end;
      const sentTimes = b.sales_start !== undefined || b.sales_end !== undefined;
      if (sentTimes) {
        if (b.sales_start !== undefined) instant(b.sales_start);
        window(start, end);
      }
      if (status === 'cancelled') throw conflict('Event is cancelled', 'event_cancelled');
      const quantity = b.quantity ?? cur.quantity;
      if (b.quantity !== undefined) {
        const held = await tx.query(`SELECT ${HELD_SQL} AS held FROM ticket_types t WHERE t.id = $1`, [ttId]);
        if (quantity < cur.sold_qty + Number(held.rows[0].held)) throw conflict('Quantity below sold and held', 'quantity_below_sold');
      }
      await tx.query(
        `UPDATE ticket_types SET name = $2, price_cents = $3, quantity = $4, max_per_order = $5, sales_start = $6, sales_end = $7, fee_cents = $8 WHERE id = $1`,
        [ttId, b.name ?? cur.name, b.price_cents ?? cur.price_cents, quantity, b.max_per_order ?? cur.max_per_order, start, end, b.fee_cents ?? cur.fee_cents],
      );
      return ttRow(tx, ttId!);
    });
    return { ticket_type: toTicketType(row) };
  });
}
