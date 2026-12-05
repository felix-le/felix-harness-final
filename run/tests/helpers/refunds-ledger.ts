import { request } from './http.js';
import { key } from './orders-create.js';
import { mkPending, payOrder } from './pay-cancel-expiry.js';

export { key };

export const refund = (baseUrl: string, token: string | undefined, orgId: string, orderId: string, ticketIds: unknown, idemKey: string | null = key()) => {
  const headers: Record<string, string> = {};
  if (idemKey !== null) headers['idempotency-key'] = idemKey;
  return request(baseUrl, 'POST', `/api/orgs/${orgId}/orders/${orderId}/refunds`, { token, headers, body: { ticket_ids: ticketIds } });
};

export const ledger = (baseUrl: string, token: string | undefined, orgId: string, qs = '') =>
  request(baseUrl, 'GET', `/api/orgs/${orgId}/ledger${qs}`, { token });

/** Paid order of `qty` units at `price` by `s.buyer`; returns the sale, the order and its tickets. */
export async function mkPaid(baseUrl: string, qty = 3, price = 1000, quantity = 20) {
  const p = await mkPending(baseUrl, qty, price, quantity);
  const r = await payOrder(baseUrl, p.buyer.token, p.order.id);
  return { ...p, order: r.body.order as any, tickets: r.body.tickets as any[] };
}
