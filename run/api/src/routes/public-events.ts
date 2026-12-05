import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { notFound, validation } from '../errors.js';
import { buildPage, parsePage } from '../cursor.js';
import { EVENT_COLS, EVT_ID_RE, toEvent, ticketTypesOf } from '../inventory.js';

// Public routes: no `auth` config, so any Authorization header is ignored.
export default async function publicEvents(app: FastifyInstance) {
  app.get('/api/events', async (req) => {
    const q = req.query as Record<string, unknown>;
    if (q.org !== undefined && typeof q.org !== 'string') throw validation('Invalid org');
    const org = (q.org as string | undefined) ?? null;
    const scope = `pubevents:${org ?? ''}`;
    const { limit, afterSeq } = await parsePage(q, scope);
    const { rows } = await pool.query(
      `SELECT ${EVENT_COLS} FROM events e
        WHERE e.status = 'published' AND ($1::text IS NULL OR e.org_id = (SELECT id FROM orgs WHERE slug = $1))
          AND ($2::bigint IS NULL OR e.seq > $2)
        ORDER BY e.seq LIMIT $3`,
      [org, afterSeq, limit + 1],
    );
    return buildPage(rows, limit, scope, toEvent);
  });

  app.get('/api/events/:eventId', async (req) => {
    const { eventId } = req.params as { eventId: string };
    const { rows } = EVT_ID_RE.test(eventId)
      ? await pool.query(`SELECT ${EVENT_COLS} FROM events e WHERE e.id = $1 AND e.status = 'published'`, [eventId])
      : { rows: [] as any[] };
    if (!rows[0]) throw notFound();
    return { event: toEvent(rows[0]), ticket_types: await ticketTypesOf(pool, eventId) };
  });
}
