import { randomBytes } from 'node:crypto';
import { request, register } from './http.js';

export const uniqueSlug = () => `o-${randomBytes(5).toString('hex')}`;

export async function mkUser(baseUrl: string, name = 'Test User') {
  const r = await register(baseUrl, { name });
  return { token: r.token as string, user: r.user, email: r.email };
}

export async function mkOrg(baseUrl: string, token: string, over: { name?: string; slug?: string } = {}) {
  const res = await request(baseUrl, 'POST', '/api/orgs', { token, body: { name: over.name ?? 'Org', slug: over.slug ?? uniqueSlug() } });
  return { res, org: res.body?.org };
}

export const addMember = (baseUrl: string, token: string, orgId: string, email: string, role: string) =>
  request(baseUrl, 'POST', `/api/orgs/${orgId}/members`, { token, body: { email, role } });
