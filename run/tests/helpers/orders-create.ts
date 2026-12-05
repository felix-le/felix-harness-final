import { randomBytes } from 'node:crypto';
import { request } from './http.js';
import { mkUser, mkOrg } from './orgs.js';
import { mkEvent, mkTicketType } from './events.js';

export const key = () => `k-${randomBytes(8).toString('hex')}`;

export function placeOrder(baseUrl: string, token: string | undefined, eventId: string, items: unknown, idemKey: string | null = key()) {
  const headers: Record<string, string> = {};
  if (idemKey !== null) headers['idempotency-key'] = idemKey;
  return request(baseUrl, 'POST', `/api/events/${eventId}/orders`, { token, headers, body: { items } });
}

/** Org + published event with ticket types; `tts` are ticket type bodies. */
export async function mkSale(baseUrl: string, tts: Record<string, unknown>[] = [{}], evOver: Record<string, unknown> = {}) {
  const owner = await mkUser(baseUrl);
  const { org } = await mkOrg(baseUrl, owner.token);
  const { event } = await mkEvent(baseUrl, owner.token, org.id, evOver);
  const types: any[] = [];
  for (const o of tts) types.push((await mkTicketType(baseUrl, owner.token, org.id, event.id, o)).tt);
  await request(baseUrl, 'POST', `/api/orgs/${org.id}/events/${event.id}/publish`, { token: owner.token });
  const buyer = await mkUser(baseUrl);
  return { owner, org, event, types, buyer };
}

export const remainingOf = async (baseUrl: string, eventId: string, ttId: string) => {
  const r = await request(baseUrl, 'GET', `/api/events/${eventId}`);
  return r.body.ticket_types.find((t: any) => t.id === ttId).remaining as number;
};
