import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, uniqueEmail, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, mkOrg, addMember } from './helpers/orgs.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const req = (m: string, p: string, token?: string, body?: unknown) => request(srv.baseUrl, m, p, { token, body });
const isErr = (r: { status: number; body: any }, s: number, c: string) => {
  expect(r.status).toBe(s);
  expect(r.body.error.code).toBe(c);
};
async function setup() {
  const owner = await mkUser(srv.baseUrl);
  const staff = await mkUser(srv.baseUrl);
  const outsider = await mkUser(srv.baseUrl);
  const { org } = await mkOrg(srv.baseUrl, owner.token);
  const r = await addMember(srv.baseUrl, owner.token, org.id, staff.email, 'staff');
  expect(r.status).toBe(201);
  return { owner, staff, outsider, org };
}

describe('members', () => {
  it('add 201 shape {user, role}; list shows both; email case-insensitive', async () => {
    const { owner, staff, org } = await setup();
    const c = await mkUser(srv.baseUrl);
    const r = await addMember(srv.baseUrl, owner.token, org.id, c.email.toUpperCase(), 'owner');
    expect(r.status).toBe(201);
    expect(Object.keys(r.body).sort()).toEqual(['role', 'user']);
    expect(r.body.user.id).toBe(c.user.id);
    expect(r.body.role).toBe('owner');
    const l = await req('GET', `/api/orgs/${org.id}/members`, staff.token);
    expect(l.status).toBe(200);
    expect(l.body.items.map((m: any) => m.user.id)).toEqual([owner.user.id, staff.user.id, c.user.id]);
    expect(l.body.items[0]).toEqual({ user: owner.user, role: 'owner' });
    expect(l.body.next_cursor).toBeNull();
  });
  it('list: non-member 404, 400 bad limit', async () => {
    const { owner, outsider, org } = await setup();
    isErr(await req('GET', `/api/orgs/${org.id}/members`, outsider.token), 404, 'not_found');
    isErr(await req('GET', `/api/orgs/${org.id}/members?limit=x`, owner.token), 400, 'validation_error');
  });
  it('add: check order 404 -> 403 -> 400 -> 404 user -> 409', async () => {
    const { owner, staff, outsider, org } = await setup();
    isErr(await addMember(srv.baseUrl, outsider.token, org.id, staff.email, 'staff'), 404, 'not_found');
    isErr(await addMember(srv.baseUrl, staff.token, org.id, outsider.email, 'staff'), 403, 'forbidden');
    isErr(await req('POST', `/api/orgs/${org.id}/members`, staff.token, { bad: 1 }), 403, 'forbidden');
    isErr(await req('POST', `/api/orgs/${org.id}/members`, owner.token, { email: outsider.email, role: 'admin' }), 400, 'validation_error');
    isErr(await req('POST', `/api/orgs/${org.id}/members`, owner.token, { email: outsider.email }), 400, 'validation_error');
    isErr(await addMember(srv.baseUrl, owner.token, org.id, uniqueEmail('ghost'), 'staff'), 404, 'not_found');
    isErr(await addMember(srv.baseUrl, owner.token, org.id, staff.email, 'owner'), 409, 'already_member');
    isErr(await addMember(srv.baseUrl, owner.token, 'org_nope', staff.email, 'staff'), 404, 'not_found');
  });
  it('patch: owner changes role; staff 403; non-member 404; unknown target 404; 400', async () => {
    const { owner, staff, outsider, org } = await setup();
    const p = `/api/orgs/${org.id}/members/${staff.user.id}`;
    isErr(await req('PATCH', p, outsider.token, { role: 'owner' }), 404, 'not_found');
    isErr(await req('PATCH', p, staff.token, { role: 'owner' }), 403, 'forbidden');
    isErr(await req('PATCH', `/api/orgs/${org.id}/members/${outsider.user.id}`, owner.token, { role: 'staff' }), 404, 'not_found');
    isErr(await req('PATCH', p, owner.token, { role: 'x' }), 400, 'validation_error');
    const ok = await req('PATCH', p, owner.token, { role: 'owner' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ user: staff.user, role: 'owner' });
  });
  it('last owner cannot be demoted or removed (409 last_owner); self-removal ok with 2 owners', async () => {
    const { owner, staff, org } = await setup();
    const me = `/api/orgs/${org.id}/members/${owner.user.id}`;
    isErr(await req('PATCH', me, owner.token, { role: 'staff' }), 409, 'last_owner');
    isErr(await req('DELETE', me, owner.token), 409, 'last_owner');
    await req('PATCH', `/api/orgs/${org.id}/members/${staff.user.id}`, owner.token, { role: 'owner' });
    expect((await req('DELETE', me, owner.token)).status).toBe(204);
    isErr(await req('GET', `/api/orgs/${org.id}`, owner.token), 404, 'not_found');
    // owner no-op patch (owner -> owner) of the sole owner is allowed
    expect((await req('PATCH', `/api/orgs/${org.id}/members/${staff.user.id}`, staff.token, { role: 'owner' })).status).toBe(200);
  });
  it('delete: staff 403, outsider 404, unknown target 404, remove staff 204', async () => {
    const { owner, staff, outsider, org } = await setup();
    const p = `/api/orgs/${org.id}/members/${staff.user.id}`;
    isErr(await req('DELETE', p, outsider.token), 404, 'not_found');
    isErr(await req('DELETE', p, staff.token), 403, 'forbidden');
    isErr(await req('DELETE', `/api/orgs/${org.id}/members/${outsider.user.id}`, owner.token), 404, 'not_found');
    expect((await req('DELETE', p, owner.token)).status).toBe(204);
    isErr(await req('GET', `/api/orgs/${org.id}`, staff.token), 404, 'not_found');
  });
  it('I8 under concurrency: two owners demote/remove each other, one owner survives', async () => {
    const { owner, staff, org } = await setup();
    await req('PATCH', `/api/orgs/${org.id}/members/${staff.user.id}`, owner.token, { role: 'owner' });
    const a = `/api/orgs/${org.id}/members/${owner.user.id}`;
    const b = `/api/orgs/${org.id}/members/${staff.user.id}`;
    const rs = await Promise.all([
      req('PATCH', a, staff.token, { role: 'staff' }),
      req('PATCH', b, owner.token, { role: 'staff' }),
      req('DELETE', a, staff.token),
      req('DELETE', b, owner.token),
    ]);
    for (const r of rs) expect([200, 204, 404, 403, 409]).toContain(r.status);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM memberships WHERE org_id = $1 AND role = 'owner'`, [org.id]);
    expect(rows[0].n).toBeGreaterThanOrEqual(1);
  });
  it('B7: removing an org member also deletes that user\'s team rows in the same org only', async () => {
    const { owner, staff, org } = await setup();
    const t = await req('POST', `/api/orgs/${org.id}/teams`, owner.token, { name: 'T' });
    expect(t.status).toBe(201);
    const a = await req('POST', `/api/orgs/${org.id}/teams/${t.body.team.id}/members`, owner.token, { user_id: staff.user.id, role: 'member' });
    expect(a.status).toBe(201);
    expect((await pool.query(`SELECT 1 FROM team_members WHERE org_id = $1 AND user_id = $2`, [org.id, staff.user.id])).rowCount).toBe(1);
    expect((await req('DELETE', `/api/orgs/${org.id}/members/${staff.user.id}`, owner.token)).status).toBe(204);
    expect((await pool.query(`SELECT 1 FROM team_members WHERE org_id = $1 AND user_id = $2`, [org.id, staff.user.id])).rowCount).toBe(0);
  });
});
