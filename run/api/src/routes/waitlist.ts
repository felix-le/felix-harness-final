import type { FastifyInstance } from 'fastify';
import { withTx } from '../db.js';
import { joinWaitlist, leaveWaitlist, myPosition } from '../waitlist.js';

const auth = { config: { auth: true } };
type P = { eventId: string; ttId: string };
const BASE = '/api/events/:eventId/ticket-types/:ttId/waitlist';

export default async function waitlist(app: FastifyInstance) {
  app.post(BASE, auth, async (req, reply) => {
    const { eventId, ttId } = req.params as P;
    const out = await withTx((tx) => joinWaitlist(tx, req.user!.id, eventId, ttId));
    return reply.status(201).send(out);
  });
  app.delete(BASE, auth, async (req, reply) => {
    const { eventId, ttId } = req.params as P;
    await withTx((tx) => leaveWaitlist(tx, req.user!.id, eventId, ttId));
    return reply.status(204).send();
  });
  app.get(`${BASE}/me`, auth, async (req) => {
    const { eventId, ttId } = req.params as P;
    return withTx((tx) => myPosition(tx, req.user!.id, eventId, ttId));
  });
}
