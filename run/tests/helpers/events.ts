import { request } from './http.js';
import { mkUser, mkOrg, addMember } from './orgs.js';

export const evBody = (over: Record<string, unknown> = {}) => ({
  title: 'Launch',
  description: 'desc',
  timezone: 'America/Toronto',
  starts_at_local: '2027-06-10T10:00',
  ends_at_local: '2027-06-10T12:00',
  ...over,
});
export const ttBody = (over: Record<string, unknown> = {}) => ({ name: 'GA', price_cents: 2500, quantity: 100, ...over });

export async function mkEvent(baseUrl: string, token: string, orgId: string, over: Record<string, unknown> = {}) {
  const res = await request(baseUrl, 'POST', `/api/orgs/${orgId}/events`, { token, body: evBody(over) });
  return { res, event: res.body?.event };
}

export async function mkTicketType(baseUrl: string, token: string, orgId: string, eventId: string, over: Record<string, unknown> = {}) {
  const res = await request(baseUrl, 'POST', `/api/orgs/${orgId}/events/${eventId}/ticket-types`, { token, body: ttBody(over) });
  return { res, tt: res.body?.ticket_type };
}

/** Owner + staff + outsider, one org. */
export async function mkTeam(baseUrl: string) {
  const owner = await mkUser(baseUrl);
  const staff = await mkUser(baseUrl);
  const outsider = await mkUser(baseUrl);
  const { org } = await mkOrg(baseUrl, owner.token);
  await addMember(baseUrl, owner.token, org.id, staff.email, 'staff');
  return { owner, staff, outsider, org };
}

export async function mkPublished(baseUrl: string, token: string, orgId: string, over: Record<string, unknown> = {}) {
  const { event } = await mkEvent(baseUrl, token, orgId, over);
  const { tt } = await mkTicketType(baseUrl, token, orgId, event.id);
  const pub = await request(baseUrl, 'POST', `/api/orgs/${orgId}/events/${event.id}/publish`, { token });
  return { event: pub.body.event, tt };
}
