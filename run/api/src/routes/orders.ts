import type { FastifyInstance } from 'fastify';
import { pool, withTx } from '../db.js';
import { notFound } from '../errors.js';
import { buildPage, parsePage } from '../cursor.js';
import { cancelOrder } from '../orders/cancel.js';
import { payOrder } from '../orders/pay.js';
import { getOrderBody, listMyTickets, listOrders, visibleOrder } from '../orders/read.js';
import { getOrgFor, isOrgId } from '../orgs/repo.js';
import '../jobs/sweeper.js';

const auth = { config: { auth: true } };

export default async function orders(app: FastifyInstance) {
  app.post('/api/orders/:orderId/pay', auth, async (req) => {
    const { orderId } = req.params as { orderId: string };
    return withTx((tx) => payOrder(tx, req.user!.id, orderId, req.body));
  });
  app.post('/api/orders/:orderId/cancel', auth, async (req) => {
    const { orderId } = req.params as { orderId: string };
    return withTx((tx) => cancelOrder(tx, req.user!.id, orderId));
  });
  app.get('/api/orders/:orderId', auth, async (req) => {
    const { orderId } = req.params as { orderId: string };
    const v = await visibleOrder(pool, orderId, req.user!.id);
    if (!v) throw notFound();
    // Buyer sees `code` only on tickets they still hold; org members who cover the event see all (twist 2 C5a).
    return getOrderBody(pool, v, { emailLc: req.user!.email.toLowerCase(), staff: !!(v.role && v.covered) });
  });
  app.get('/api/me/orders', auth, async (req) => {
    const scope = `me-orders:${req.user!.id}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    const rows = await listOrders(pool, 'user_id', req.user!.id, afterSeq, limit + 1);
    return buildPage(rows, limit, scope, (r) => r.order);
  });
  app.get('/api/me/tickets', auth, async (req) => {
    const scope = `me-tickets:${req.user!.id}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    const rows = await listMyTickets(pool, req.user!.id, afterSeq, limit + 1);
    return buildPage(rows, limit, scope, (r) => r.ticket);
  });
  app.get('/api/orgs/:orgId/orders', auth, async (req) => {
    const { orgId } = req.params as { orgId: string };
    const org = isOrgId(orgId) ? await getOrgFor(pool, orgId, req.user!.id) : null;
    if (!org) throw notFound();
    // Cursor scope carries the caller kind and, for restricted callers, the user id (no replay across callers).
    const restricted = org.role !== 'owner';
    const scope = restricted ? `org-orders:${orgId}:staff:${req.user!.id}` : `org-orders:${orgId}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    const rows = await listOrders(pool, 'org_id', orgId, afterSeq, limit + 1, restricted ? req.user!.id : undefined);
    return buildPage(rows, limit, scope, (r) => r.order);
  });
}
