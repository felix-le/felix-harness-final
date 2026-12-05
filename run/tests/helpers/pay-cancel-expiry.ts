import { request } from './http.js';
import { mkSale, placeOrder } from './orders-create.js';

export const OK_CARD = '4242424242424242';
export const DECLINE_CARD = '4000000000000002';

export const payOrder = (baseUrl: string, token: string | undefined, orderId: string, card: unknown = OK_CARD) =>
  request(baseUrl, 'POST', `/api/orders/${orderId}/pay`, { token, body: { card_number: card } });
export const cancelOrder = (baseUrl: string, token: string | undefined, orderId: string) =>
  request(baseUrl, 'POST', `/api/orders/${orderId}/cancel`, { token });
export const getOrder = (baseUrl: string, token: string | undefined, orderId: string) =>
  request(baseUrl, 'GET', `/api/orders/${orderId}`, { token });

/** Sale with one paid ticket type and a pending order of `qty` units by `s.buyer`. */
export async function mkPending(baseUrl: string, qty = 2, price = 1500, quantity = 20) {
  const s = await mkSale(baseUrl, [{ price_cents: price, quantity }]);
  const r = await placeOrder(baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: qty }]);
  return { ...s, order: r.body.order as any, ttId: s.types[0].id as string };
}
