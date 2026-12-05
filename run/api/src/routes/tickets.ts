import type { FastifyInstance } from 'fastify';
import { withTx } from '../db.js';
import { getHeldTicket, transferTicket } from '../tickets/transfer.js';

const auth = { config: { auth: true } };

export default async function tickets(app: FastifyInstance) {
  app.post('/api/tickets/:ticketId/transfer', auth, async (req) => {
    const { ticketId } = req.params as { ticketId: string };
    return withTx((tx) => transferTicket(tx, req.user!, ticketId, req.body));
  });
  app.get('/api/tickets/:ticketId', auth, async (req) => {
    const { ticketId } = req.params as { ticketId: string };
    return withTx((tx) => getHeldTicket(tx, req.user!, ticketId));
  });
}
