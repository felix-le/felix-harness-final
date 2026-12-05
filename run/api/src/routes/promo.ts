// Promo code routes (twist 2, J23). Owner and staff of a covered event; everyone else 404 (no 403 cell).
import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import { pool, withTx } from '../db.js';
import type { Tx } from '../db.js';
import { conflict, notFound, validation } from '../errors.js';
import { newId } from '../ids.js';
import { parseBody, check } from '../validate.js';
import { buildPage, parsePage } from '../cursor.js';
import * as orgs from '../orgs/repo.js';
import { EVT_ID_RE, TT_ID_RE } from '../inventory.js';
import { parseInstant } from '../time.js';
import { assertEventVisible } from '../orders/read.js';
import { PROMO_ID_RE, lockPromos, releaseDead } from '../promo/redeem.js';

const auth = { config: { auth: true } };
type P = { orgId: string; eventId: string; promoId?: string };
const MAX = Number.MAX_SAFE_INTEGER;

const CreateBody = Type.Object({
  code: Type.String({ pattern: '^[A-Za-z0-9-]{4,32}$' }),
  discount_type: Type.Union([Type.Literal('percent'), Type.Literal('amount')]),
  discount_value: Type.Integer({ minimum: 1, maximum: MAX }),
  max_redemptions: Type.Optional(Type.Union([Type.Integer({ minimum: 1, maximum: MAX }), Type.Null()])),
  ticket_type_ids: Type.Optional(Type.Array(Type.String({ maxLength: 64 }), { maxItems: 200 })),
  starts_at: Type.Optional(Type.Union([Type.String({ maxLength: 40 }), Type.Null()])),
  ends_at: Type.Optional(Type.Union([Type.String({ maxLength: 40 }), Type.Null()])),
  active: Type.Optional(Type.Boolean()),
});
const PatchBody = Type.Object({
  max_redemptions: Type.Optional(Type.Union([Type.Integer({ minimum: 1, maximum: MAX }), Type.Null()])),
  ends_at: Type.Optional(Type.Union([Type.String({ maxLength: 40 }), Type.Null()])),
  active: Type.Optional(Type.Boolean()),
});
const NON_EDITABLE = ['code', 'discount_type', 'discount_value', 'ticket_type_ids', 'starts_at', 'id', 'redemptions', 'created_at', 'event_id'];

const instant = (v: string | null | undefined): Date | null => {
  if (v === null || v === undefined) return null;
  const t = parseInstant(v);
  if (t === null) throw validation('Invalid timestamp');
  return new Date(t);
};

// redemptions shown = stored count minus live rows whose order is already dead by the clock (D76); never locks.
const COLS = `p.id, p.code, p.discount_type, p.discount_value, p.ticket_type_ids, p.starts_at, p.ends_at, p.max_redemptions, p.active, p.created_at, p.seq,
  (p.redemptions - (SELECT count(*) FROM promo_redemptions pr JOIN orders o ON o.id = pr.order_id
                     WHERE pr.promo_id = p.id AND pr.released_at IS NULL
                       AND (o.status IN ('cancelled', 'expired') OR (o.status = 'pending' AND o.expires_at <= clock_timestamp()))))::bigint AS redemptions`;

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const toPromo = (r: any) => ({
  id: r.id, code: r.code, discount_type: r.discount_type, discount_value: Number(r.discount_value),
  max_redemptions: r.max_redemptions === null ? null : Number(r.max_redemptions), redemptions: Number(r.redemptions),
  ticket_type_ids: r.ticket_type_ids, starts_at: iso(r.starts_at), ends_at: iso(r.ends_at), active: r.active, created_at: iso(r.created_at),
});

/** Membership (404), event of the org (404), covered by the actor (404). Returns the event status; locks the event FOR SHARE. */
async function guard(tx: Tx, orgId: string, eventId: string, userId: string): Promise<string> {
  const org = orgs.isOrgId(orgId) && EVT_ID_RE.test(eventId) ? await orgs.getOrgFor(tx, orgId, userId) : null;
  if (!org) throw notFound();
  const { rows } = await tx.query(`SELECT status FROM events WHERE id = $1 AND org_id = $2 FOR SHARE`, [eventId, orgId]);
  if (!rows[0]) throw notFound();
  await assertEventVisible(tx, orgId, eventId, userId, org.role);
  return rows[0].status as string;
}

export default async function promoRoutes(app: FastifyInstance) {
  app.post('/api/orgs/:orgId/events/:eventId/promo-codes', auth, async (req, reply) => {
    const { orgId, eventId } = req.params as P;
    const row = await withTx(async (tx) => {
      const status = await guard(tx, orgId, eventId, req.user!.id);
      const b = parseBody(req, CreateBody);
      const starts = instant(b.starts_at);
      const ends = instant(b.ends_at);
      if (starts && ends && starts.getTime() >= ends.getTime()) throw validation('starts_at must be before ends_at');
      if (b.discount_type === 'percent' && b.discount_value > 100) throw validation('percent is 1 to 100');
      const tts = [...new Set(b.ticket_type_ids ?? [])];
      if (tts.some((t) => !TT_ID_RE.test(t))) throw validation('Unknown ticket type');
      if (tts.length) {
        const ok = await tx.query(`SELECT count(*)::int AS n FROM ticket_types WHERE id = ANY($1::text[]) AND event_id = $2`, [tts, eventId]);
        if (ok.rows[0].n !== tts.length) throw validation('Ticket type does not belong to this event');
      }
      if (status === 'cancelled') throw conflict('Event is cancelled', 'event_cancelled');
      const id = newId('prm');
      await tx.query(
        `INSERT INTO promo_codes (id, event_id, code, code_lc, discount_type, discount_value, ticket_type_ids, starts_at, ends_at, max_redemptions, active)
         VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10, $11)`,
        [id, eventId, b.code.toUpperCase(), b.code.toLowerCase(), b.discount_type, b.discount_value, tts, starts, ends, b.max_redemptions ?? null, b.active ?? true],
      );
      return (await tx.query(`SELECT ${COLS} FROM promo_codes p WHERE p.id = $1`, [id])).rows[0];
    });
    return reply.status(201).send({ promo_code: toPromo(row) });
  });

  app.get('/api/orgs/:orgId/events/:eventId/promo-codes', auth, async (req) => {
    const { orgId, eventId } = req.params as P;
    const me = orgs.isOrgId(orgId) && EVT_ID_RE.test(eventId) ? await orgs.getOrgFor(pool, orgId, req.user!.id) : null;
    if (!me) throw notFound();
    await assertEventVisible(pool, orgId, eventId, req.user!.id, me.role);
    const scope = `promo:${eventId}`;
    const { limit, afterSeq } = await parsePage(req.query as Record<string, unknown>, scope);
    const { rows } = await pool.query(`SELECT ${COLS} FROM promo_codes p WHERE p.event_id = $1 AND ($2::bigint IS NULL OR p.seq > $2) ORDER BY p.seq LIMIT $3`, [eventId, afterSeq, limit + 1]);
    return buildPage(rows, limit, scope, toPromo);
  });

  app.patch('/api/orgs/:orgId/events/:eventId/promo-codes/:promoId', auth, async (req) => {
    const { orgId, eventId, promoId } = req.params as P;
    const row = await withTx(async (tx) => {
      const status = await guard(tx, orgId, eventId, req.user!.id);
      const found = PROMO_ID_RE.test(promoId!) ? await tx.query(`SELECT starts_at FROM promo_codes WHERE id = $1 AND event_id = $2`, [promoId, eventId]) : { rowCount: 0, rows: [] as any[] };
      if (!found.rowCount) throw notFound();
      const raw = req.body as Record<string, unknown> | null;
      if (raw && typeof raw === 'object' && NON_EDITABLE.some((k) => k in raw)) throw validation('Field cannot be changed');
      const b = check(PatchBody, raw);
      if (b.max_redemptions === undefined && b.ends_at === undefined && b.active === undefined) throw validation('Nothing to change');
      const ends = b.ends_at === undefined ? undefined : instant(b.ends_at);
      if (status === 'cancelled') throw conflict('Event is cancelled', 'event_cancelled');
      // Promo row lock (after the event row), release dead holds, then one conditional UPDATE (I33).
      await lockPromos(tx, [promoId!]);
      await releaseDead(tx, [promoId!]);
      const starts = (await tx.query(`SELECT starts_at FROM promo_codes WHERE id = $1`, [promoId])).rows[0].starts_at as Date | null;
      if (ends && starts && ends.getTime() <= starts.getTime()) throw validation('ends_at must be after starts_at');
      const upd = await tx.query(
        `UPDATE promo_codes SET
           max_redemptions = CASE WHEN $2::boolean THEN $3::bigint ELSE max_redemptions END,
           ends_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE ends_at END,
           active = COALESCE($6::boolean, active)
         WHERE id = $1 AND (NOT $2::boolean OR $3::bigint IS NULL OR redemptions <= $3::bigint) RETURNING id`,
        [promoId, b.max_redemptions !== undefined, b.max_redemptions ?? null, ends !== undefined, ends ?? null, b.active ?? null],
      );
      if (!upd.rowCount) throw conflict('max_redemptions is below the current redemptions', 'max_redemptions_below_used');
      return (await tx.query(`SELECT ${COLS} FROM promo_codes p WHERE p.id = $1`, [promoId])).rows[0];
    });
    return { promo_code: toPromo(row) };
  });
}
