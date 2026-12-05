import type { FastifyInstance } from 'fastify';
import { withTx } from '../db.js';
import { createOrder } from '../orders/create.js';

export default async function ordersCreate(app: FastifyInstance) {
  app.post('/api/events/:eventId/orders', { config: { auth: true } }, async (req, reply) => {
    const { eventId } = req.params as { eventId: string };
    const out = await withTx((tx) => createOrder(tx, req.user!.id, eventId, req.headers['idempotency-key'], req.body));
    return reply.status(out.status).send(out.body);
  });
}
