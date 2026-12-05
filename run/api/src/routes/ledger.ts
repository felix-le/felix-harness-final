import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { forbidden, notFound } from '../errors.js';
import { buildPage, parsePage } from '../cursor.js';
import { leadsAnyTeam, ledEventSql } from '../teams/access.js';
import { getOrgFor, isOrgId } from '../orgs/repo.js';

const auth = { config: { auth: true } };

export default async function ledger(app: FastifyInstance) {
  app.get('/api/orgs/:orgId/ledger', auth, async (req) => {
    const { orgId } = req.params as { orgId: string };
    const me = isOrgId(orgId) ? await getOrgFor(pool, orgId, req.user!.id) : null;
    if (!me) throw notFound();
    const owner = me.role === 'owner';
    if (!owner && !(await leadsAnyTeam(pool, orgId, req.user!.id))) throw forbidden();
    const scope = owner ? `ledger:${orgId}` : `ledger:${orgId}:lead:${req.user!.id}`;
    const filter = owner ? '' : ` AND EXISTS (SELECT 1 FROM orders o JOIN events ev ON ev.id = o.event_id AND ev.org_id = o.org_id WHERE o.id = ledger_entries.order_id AND ${ledEventSql('ev', '$1', '$4')})`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    // One snapshot so the page and the summary agree.
    const c = await pool.connect();
    try {
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const { rows } = await c.query(
        `SELECT id, order_id, type, amount_cents, created_at, seq FROM ledger_entries
          WHERE org_id = $1 AND ($2::bigint IS NULL OR seq > $2)${filter} ORDER BY seq LIMIT $3`,
        owner ? [orgId, afterSeq, limit + 1] : [orgId, afterSeq, limit + 1, req.user!.id],
      );
      const s = (
        await c.query(
          `SELECT COALESCE(sum(amount_cents) FILTER (WHERE type = 'payment'), 0)::bigint AS gross,
                  COALESCE(sum(amount_cents) FILTER (WHERE type = 'refund'), 0)::bigint AS refunded
             FROM ledger_entries WHERE org_id = $1${filter.replace('$4', '$2')}`,
          owner ? [orgId] : [orgId, req.user!.id],
        )
      ).rows[0];
      // fees_cents: fees of tickets of ever-paid orders minus fees actually refunded (event cancel refunds the fee, a normal refund does not).
      // tax_cents: tax of the tickets still not void.
      const f = (
        await c.query(
          `SELECT COALESCE(sum(t.fee_cents - GREATEST(COALESCE(t.refunded_cents, 0) - t.price_paid_cents - t.tax_cents, 0)), 0)::bigint AS fees,
                  COALESCE(sum(t.tax_cents) FILTER (WHERE t.status <> 'void'), 0)::bigint AS tax
             FROM tickets t WHERE t.order_id IN (SELECT order_id FROM ledger_entries WHERE org_id = $1 AND type = 'payment'${filter.replace('$4', '$2')})`,
          owner ? [orgId] : [orgId, req.user!.id],
        )
      ).rows[0];
      await c.query('COMMIT');
      const page = await buildPage(
        rows.map((r: any) => ({ seq: r.seq as number, entry: { id: r.id, order_id: r.order_id, type: r.type, amount_cents: r.amount_cents as number, created_at: r.created_at.toISOString() } })),
        limit,
        scope,
        (r) => r.entry,
      );
      return { ...page, summary: { gross_cents: s.gross as number, refunded_cents: s.refunded as number, net_cents: (s.gross - s.refunded) as number, fees_cents: f.fees as number, tax_cents: f.tax as number } };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  });
}
