import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import { pool, withTx, type Tx } from '../db.js';
import { AppError, conflict, notFound, validation } from '../errors.js';
import { newId } from '../ids.js';
import { parseBody } from '../validate.js';
import { buildPage, parsePage } from '../cursor.js';
import * as orgs from '../orgs/repo.js';
import { EVENT_COLS, EVT_ID_RE, toEvent, ticketTypesOf } from '../inventory.js';
import { InvalidLocalTime, isValidTimezone, localToUtc, parseLocal } from '../time.js';

const auth = { config: { auth: true } };
type P = { orgId: string; eventId: string };

const Str = (min: number, max: number) => Type.String({ minLength: min, maxLength: max });
const CreateEvent = Type.Object({
  title: Str(1, 200),
  description: Type.Optional(Str(0, 5000)),
  timezone: Str(1, 64),
  starts_at_local: Str(1, 32),
  ends_at_local: Str(1, 32),
});
const PatchEvent = Type.Partial(CreateEvent);

/** Validate tz + local times, convert to UTC (gap -> 400 invalid_local_time, fold -> earlier), ends > starts. */
function resolveTimes(tz: string, startLocal: string, endLocal: string) {
  if (!isValidTimezone(tz)) throw validation('Unknown timezone');
  const s = parseLocal(startLocal);
  const e = parseLocal(endLocal);
  if (!s || !e) throw validation('Invalid local time');
  let sUtc: number, eUtc: number;
  try {
    sUtc = localToUtc(tz, s);
    eUtc = localToUtc(tz, e);
  } catch (err) {
    if (err instanceof InvalidLocalTime) {
      throw new AppError(400, 'invalid_local_time', 'Local time does not exist in this timezone');
    }
    throw err;
  }
  if (eUtc <= sUtc) throw validation('ends_at_local must be after starts_at_local');
  return { startLocal, endLocal, sUtc: new Date(sUtc), eUtc: new Date(eUtc) };
}

/** Org membership first (non-member = 404), then the event of that org. Returns role + locked event when `lock`. */
async function load(db: Pool_or_Tx, orgId: string, eventId: string, userId: string, lock = false) {
  const org = EVT_ID_RE.test(eventId) && orgs.isOrgId(orgId) ? await orgs.getOrgFor(db, orgId, userId) : null;
  if (!org) throw notFound();
  const { rows } = await db.query(
    `SELECT ${EVENT_COLS} FROM events e WHERE e.id = $1 AND e.org_id = $2${lock ? ' FOR UPDATE OF e' : ''}`,
    [eventId, orgId],
  );
  if (!rows[0]) throw notFound();
  return { role: org.role as orgs.Role, row: rows[0] };
}
type Pool_or_Tx = Tx | typeof pool;

const cancelled = () => conflict('Event is cancelled', 'event_cancelled');

export default async function events(app: FastifyInstance) {
  app.post('/api/orgs/:orgId/events', auth, async (req, reply) => {
    const { orgId } = req.params as P;
    const out = await withTx(async (tx) => {
      const org = orgs.isOrgId(orgId) ? await orgs.getOrgFor(tx, orgId, req.user!.id) : null;
      if (!org) throw notFound();
      const b = parseBody(req, CreateEvent);
      const t = resolveTimes(b.timezone, b.starts_at_local, b.ends_at_local);
      const id = newId('evt');
      await tx.query(
        `INSERT INTO events (id, org_id, title, description, timezone, starts_local, ends_local, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, $5, $6::timestamp, $7::timestamp, $8, $9)`,
        [id, orgId, b.title, b.description ?? '', b.timezone, t.startLocal, t.endLocal, t.sUtc, t.eUtc],
      );
      return (await load(tx, orgId, id, req.user!.id)).row;
    });
    return reply.status(201).send({ event: toEvent(out) });
  });

  app.get('/api/orgs/:orgId/events', auth, async (req) => {
    const { orgId } = req.params as P;
    const org = orgs.isOrgId(orgId) ? await orgs.getOrgFor(pool, orgId, req.user!.id) : null;
    if (!org) throw notFound();
    const scope = `events:${orgId}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    const { rows } = await pool.query(
      `SELECT ${EVENT_COLS} FROM events e WHERE e.org_id = $1 AND ($2::bigint IS NULL OR e.seq > $2) ORDER BY e.seq LIMIT $3`,
      [orgId, afterSeq, limit + 1],
    );
    return buildPage(rows, limit, scope, toEvent);
  });

  app.get('/api/orgs/:orgId/events/:eventId', auth, async (req) => {
    const { orgId, eventId } = req.params as P;
    const { row } = await load(pool, orgId, eventId, req.user!.id);
    return { event: toEvent(row), ticket_types: await ticketTypesOf(pool, eventId) };
  });

  app.patch('/api/orgs/:orgId/events/:eventId', auth, async (req) => {
    const { orgId, eventId } = req.params as P;
    const row = await withTx(async (tx) => {
      const { row: cur } = await load(tx, orgId, eventId, req.user!.id, true);
      const b = parseBody(req, PatchEvent);
      if (cur.status === 'cancelled') throw cancelled();
      const next = {
        title: b.title ?? cur.title,
        description: b.description ?? cur.description,
        timezone: b.timezone ?? cur.timezone,
        starts: b.starts_at_local ?? cur.starts_local_s,
        ends: b.ends_at_local ?? cur.ends_local_s,
      };
      const t = resolveTimes(next.timezone, next.starts, next.ends);
      await tx.query(
        `UPDATE events SET title = $2, description = $3, timezone = $4, starts_local = $5::timestamp, ends_local = $6::timestamp,
                starts_at = $7, ends_at = $8, updated_at = now() WHERE id = $1`,
        [eventId, next.title, next.description, next.timezone, t.startLocal, t.endLocal, t.sUtc, t.eUtc],
      );
      return (await load(tx, orgId, eventId, req.user!.id)).row;
    });
    return { event: toEvent(row) };
  });

  app.post('/api/orgs/:orgId/events/:eventId/publish', auth, async (req) => {
    const { orgId, eventId } = req.params as P;
    const row = await withTx(async (tx) => {
      const { row: cur } = await load(tx, orgId, eventId, req.user!.id, true);
      if (cur.status === 'cancelled') throw cancelled();
      if (cur.status === 'published') return cur;
      const n = await tx.query(`SELECT 1 FROM ticket_types WHERE event_id = $1 LIMIT 1`, [eventId]);
      if (!n.rowCount) throw conflict('Event has no ticket types', 'no_ticket_types');
      await tx.query(`UPDATE events SET status = 'published', updated_at = now() WHERE id = $1`, [eventId]);
      return (await load(tx, orgId, eventId, req.user!.id)).row;
    });
    return { event: toEvent(row) };
  });
}
