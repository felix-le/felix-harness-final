import type { FastifyInstance } from 'fastify';
import { pool, withTx } from '../db.js';
import { forbidden, notFound } from '../errors.js';
import { getOrgFor, isOrgId } from '../orgs/repo.js';
import { refundTickets } from '../refunds.js';

const auth = { config: { auth: true } };

export default async function refunds(app: FastifyInstance) {
  app.post('/api/orgs/:orgId/orders/:orderId/refunds', auth, async (req, reply) => {
    const { orgId, orderId } = req.params as { orgId: string; orderId: string };
    const me = isOrgId(orgId) ? await getOrgFor(pool, orgId, req.user!.id) : null;
    if (!me) throw notFound();
    if (me.role !== 'owner') throw forbidden();
    const out = await withTx((tx) => refundTickets(tx, req.user!.id, orgId, orderId, req.headers['idempotency-key'], req.body));
    return reply.status(out.status).send(out.body);
  });
}
