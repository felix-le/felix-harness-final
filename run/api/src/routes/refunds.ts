import type { FastifyInstance } from 'fastify';
import { pool, withTx } from '../db.js';
import { forbidden, notFound } from '../errors.js';
import { getOrgFor, isOrgId } from '../orgs/repo.js';
import { refundTickets } from '../refunds.js';
import { coveredEventSql, ledEventSql } from '../teams/access.js';

const auth = { config: { auth: true } };

export default async function refunds(app: FastifyInstance) {
  app.post('/api/orgs/:orgId/orders/:orderId/refunds', auth, async (req, reply) => {
    const { orgId, orderId } = req.params as { orgId: string; orderId: string };
    const me = isOrgId(orgId) ? await getOrgFor(pool, orgId, req.user!.id) : null;
    if (!me) throw notFound();
    if (me.role !== 'owner') {
      // Staff: invisible order/event -> 404, visible but not led -> 403, led -> allowed.
      const r = await pool.query(
        `SELECT ${coveredEventSql('e', '$1', '$3')} AS covered, ${ledEventSql('e', '$1', '$3')} AS led
           FROM orders o JOIN events e ON e.id = o.event_id AND e.org_id = o.org_id WHERE o.id = $2 AND o.org_id = $1`,
        [orgId, orderId, req.user!.id],
      );
      if (!r.rows[0] || !r.rows[0].covered) throw notFound();
      if (!r.rows[0].led) throw forbidden();
    }
    const out = await withTx((tx) => refundTickets(tx, req.user!.id, orgId, orderId, req.headers['idempotency-key'], req.body));
    return reply.status(out.status).send(out.body);
  });
}
