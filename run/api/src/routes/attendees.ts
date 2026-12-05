import type { FastifyInstance, FastifyRequest } from 'fastify';
import { pool } from '../db.js';
import { notFound, validation } from '../errors.js';
import { buildPage, parsePage } from '../cursor.js';
import { EVT_ID_RE } from '../inventory.js';
import { toTicket } from '../orders/tickets.js';
import { csvRow } from '../csv-write.js';
import * as orgs from '../orgs/repo.js';
import { assertEventVisible } from '../orders/read.js';

const auth = { config: { auth: true } };
type P = { orgId: string; eventId: string };
const COLS = `t.seq, t.id, t.order_id, t.event_id, t.ticket_type_id, tt.name AS ticket_type_name, t.holder_email, t.holder_name,
  t.code, t.seat, t.status, t.price_cents, t.transfer_count, t.price_paid_cents, t.fee_cents, t.tax_cents, t.refunded_cents, t.checked_in_at, t.created_at`;
const FROM = `FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id`;

// Member of the org (404) and the event belongs to it (404); owner and staff are both allowed.
async function guard(req: FastifyRequest): Promise<P> {
  const { orgId, eventId } = req.params as P;
  const me = orgs.isOrgId(orgId) && EVT_ID_RE.test(eventId) ? await orgs.getOrgFor(pool, orgId, req.user!.id) : null;
  if (!me) throw notFound();
  await assertEventVisible(pool, orgId, eventId, req.user!.id, me.role);
  return { orgId, eventId };
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export default async function attendees(app: FastifyInstance) {
  app.get('/api/orgs/:orgId/events/:eventId/attendees', auth, async (req) => {
    const { eventId } = await guard(req);
    const query = req.query as Record<string, unknown>;
    let q = '';
    if (query.q !== undefined) {
      if (typeof query.q !== 'string' || query.q.length > 200) throw validation('Invalid q');
      q = query.q;
    }
    const scope = `attendees:${eventId}:${q}`;
    const { limit, afterSeq } = await parsePage(query, scope);
    const { rows } = await pool.query(
      `SELECT ${COLS} ${FROM}
        WHERE t.event_id = $1 AND ($2::bigint IS NULL OR t.seq > $2)
          AND ($3 = '' OR t.holder_name ILIKE $4 ESCAPE '\\' OR t.holder_email ILIKE $4 ESCAPE '\\')
        ORDER BY t.seq LIMIT $5`,
      [eventId, afterSeq, q, `%${likeEscape(q)}%`, limit + 1],
    );
    return buildPage(rows, limit, scope, toTicket);
  });

  app.get('/api/orgs/:orgId/events/:eventId/attendees.csv', auth, async (req, reply) => {
    const { eventId } = await guard(req);
    const { rows } = await pool.query(`SELECT ${COLS} ${FROM} WHERE t.event_id = $1 ORDER BY t.seq`, [eventId]);
    let out = csvRow(['ticket_id', 'email', 'name', 'ticket_type', 'seat', 'status', 'checked_in_at']);
    for (const r of rows)
      out += csvRow([r.id, r.holder_email, r.holder_name, r.ticket_type_name, r.seat ?? '', r.status, r.checked_in_at ? r.checked_in_at.toISOString() : '']);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="attendees-${eventId}.csv"`)
      .send(out);
  });
}
