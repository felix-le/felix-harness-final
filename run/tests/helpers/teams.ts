// J16 fixtures for teams: the 15-row event-scoped route table (twist-delta-1 "The 15 event-scoped routes",
// each row tagged with its owning job; X71 runs in J20) and a world builder that seeds through the API only.
import { expect } from 'vitest';
import { request } from './http.js';
import { mkUser, mkOrg, addMember } from './orgs.js';

export const EVENT_SCOPED_ROUTES = [
  { n: 1, method: 'GET', path: '/api/orgs/{o}/events/{e}', job: 'J17a' },
  { n: 2, method: 'PATCH', path: '/api/orgs/{o}/events/{e}', job: 'J17a' },
  { n: 3, method: 'POST', path: '/api/orgs/{o}/events/{e}/publish', job: 'J17a' },
  { n: 4, method: 'POST', path: '/api/orgs/{o}/events/{e}/cancel', job: 'J17b' },
  { n: 5, method: 'POST', path: '/api/orgs/{o}/events/{e}/ticket-types', job: 'J17b' },
  { n: 6, method: 'PATCH', path: '/api/orgs/{o}/events/{e}/ticket-types/{tt}', job: 'J17b' },
  { n: 7, method: 'GET', path: '/api/orgs/{o}/events/{e}/attendees', job: 'J17b' },
  { n: 8, method: 'GET', path: '/api/orgs/{o}/events/{e}/attendees.csv', job: 'J17b' },
  { n: 9, method: 'POST', path: '/api/orgs/{o}/events/{e}/attendees/import', job: 'J17b' },
  { n: 10, method: 'PUT', path: '/api/orgs/{o}/events/{e}/cover', job: 'J17b' },
  { n: 11, method: 'POST', path: '/api/orgs/{o}/events/{e}/check-in', job: 'J17b' },
  { n: 12, method: 'POST', path: '/api/orgs/{o}/orders/{ord}/refunds', job: 'J18' },
  { n: 13, method: 'GET', path: '/api/orders/{ord}', job: 'J17b' },
  { n: 14, method: 'POST', path: '/api/orders/{ord}/pay', job: 'J17b' },
  { n: 15, method: 'POST', path: '/api/orders/{ord}/cancel', job: 'J17b' },
] as const;

export type Api = (m: string, p: string, token?: string, body?: unknown) => Promise<{ status: number; body: any }>;
export const mkApi = (baseUrl: string): Api => (m, p, token, body) => request(baseUrl, m, p, { token, body });
export const errIs = (r: { status: number; body: any }, s: number, c: string) => {
  expect(r.status).toBe(s);
  expect(r.body?.error?.code).toBe(c);
};

export const teamsPath = (org: string, ...rest: string[]) => `/api/orgs/${org}/teams${rest.map((r) => `/${r}`).join('')}`;

export async function mkStaff(baseUrl: string, ownerToken: string, orgId: string) {
  const u = await mkUser(baseUrl);
  const r = await addMember(baseUrl, ownerToken, orgId, u.email, 'staff');
  expect(r.status).toBe(201);
  return u;
}

/** Owner creates a team (root when no parent). Returns the team object; fails the test on non-201. */
export async function mkTeam(api: Api, ownerToken: string, orgId: string, name: string, parent?: string) {
  const r = await api('POST', teamsPath(orgId), ownerToken, parent ? { name, parent_team_id: parent } : { name });
  expect(r.status).toBe(201);
  return r.body.team as { id: string; name: string; parent_team_id: string | null };
}
export const addTeamMember = (api: Api, token: string, orgId: string, teamId: string, userId: string, role: 'lead' | 'member') =>
  api('POST', teamsPath(orgId, teamId, 'members'), token, { user_id: userId, role });
export const rmTeamMember = (api: Api, token: string, orgId: string, teamId: string, userId: string) =>
  api('DELETE', teamsPath(orgId, teamId, 'members', userId), token);

/**
 * Org with owner O; tree T > (TM > TMJ, TS); and staff actors:
 *  s0 no team; sm member of TM; lm lead of TM; la lead of T; ls lead of TS; other: outsider (not in org).
 */
export async function mkWorld(baseUrl: string) {
  const api = mkApi(baseUrl);
  const owner = await mkUser(baseUrl);
  const { org } = await mkOrg(baseUrl, owner.token);
  const T = await mkTeam(api, owner.token, org.id, 'Toronto');
  const TM = await mkTeam(api, owner.token, org.id, 'Music', T.id);
  const TS = await mkTeam(api, owner.token, org.id, 'Sports', T.id);
  const TMJ = await mkTeam(api, owner.token, org.id, 'Jazz', TM.id);
  const [s0, sm, lm, la, ls, outsider] = [
    await mkStaff(baseUrl, owner.token, org.id),
    await mkStaff(baseUrl, owner.token, org.id),
    await mkStaff(baseUrl, owner.token, org.id),
    await mkStaff(baseUrl, owner.token, org.id),
    await mkStaff(baseUrl, owner.token, org.id),
    await mkUser(baseUrl),
  ];
  for (const [t, u, role] of [[TM, sm, 'member'], [TM, lm, 'lead'], [T, la, 'lead'], [TS, ls, 'lead']] as const) {
    expect((await addTeamMember(api, owner.token, org.id, t.id, u.user.id, role)).status).toBe(201);
  }
  return { api, owner, org, T, TM, TS, TMJ, s0, sm, lm, la, ls, outsider };
}
