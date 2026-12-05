import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { notFound } from '../errors.js';
import { buildPage, parsePage } from '../cursor.js';
import { EVT_ID_RE, TT_ID_RE } from '../inventory.js';
import { EFFECTIVE_STATUS } from '../seats/seats.js';

// Public: published events only (draft, cancelled and unknown are 404); label + effective status in creation order.
export default async function seatMap(app: FastifyInstance) {
  app.get('/api/events/:eventId/ticket-types/:ttId/seats', async (req) => {
    const { eventId, ttId } = req.params as { eventId: string; ttId: string };
    const tt =
      EVT_ID_RE.test(eventId) && TT_ID_RE.test(ttId)
        ? (
            await pool.query(
              `SELECT t.id FROM ticket_types t JOIN events e ON e.id = t.event_id
                WHERE t.id = $1 AND t.event_id = $2 AND e.status = 'published' AND t.seated`,
              [ttId, eventId],
            )
          ).rows[0]
        : undefined;
    if (!tt) throw notFound();
    const scope = `seats:${ttId}`;
    const { limit, afterSeq } = await parsePage(req.query as Record<string, unknown>, scope);
    const { rows } = await pool.query(
      `SELECT s.label, s.seq, ${EFFECTIVE_STATUS} AS status FROM seats s
        WHERE s.ticket_type_id = $1 AND ($2::bigint IS NULL OR s.seq > $2) ORDER BY s.seq LIMIT $3`,
      [ttId, afterSeq, limit + 1],
    );
    return buildPage(rows, limit, scope, (r: any) => ({ label: r.label, status: r.status }));
  });
}
