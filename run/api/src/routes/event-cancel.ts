import type { FastifyInstance } from 'fastify';
import { pool, withTx } from '../db.js';
import { forbidden, notFound } from '../errors.js';
import { getOrgFor, isOrgId } from '../orgs/repo.js';
import { toEvent } from '../inventory.js';
import { cancelEvent } from '../events-cancel.js';
import { assertEventVisible } from '../orders/read.js';

export default async function eventCancel(app: FastifyInstance) {
  app.post('/api/orgs/:orgId/events/:eventId/cancel', { config: { auth: true } }, async (req) => {
    const { orgId, eventId } = req.params as { orgId: string; eventId: string };
    const me = isOrgId(orgId) ? await getOrgFor(pool, orgId, req.user!.id) : null;
    if (!me) throw notFound();
    if (me.role !== 'owner') {
      await assertEventVisible(pool, orgId, eventId, req.user!.id, me.role); // invisible or unknown: 404 before 403
      throw forbidden();
    }
    const event = await withTx(async (tx) => {
      const row = await cancelEvent(tx, orgId, eventId);
      return toEvent(row);
    });
    return { event };
  });
}
