import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb } from './helpers/db.js';
import { mkUser, mkOrg, addMember, uniqueSlug } from './helpers/orgs.js';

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

describe('orgs', () => {
  it('create 201, creator is owner, org shape exact', async () => {
    const a = await mkUser(srv.baseUrl);
    const { res } = await mkOrg(srv.baseUrl, a.token, { name: 'Acme', slug: 'acme-' + uniqueSlug() });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.org).sort()).toEqual(['created_at', 'id', 'name', 'slug']);
    expect(res.body.org.id).toMatch(/^org_[A-Za-z0-9_-]{22}$/);
    const list = await req('GET', '/api/orgs', a.token);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].role).toBe('owner');
    expect(list.body.next_cursor).toBeNull();
  });
  it('401 without token', async () => {
    isErr(await req('POST', '/api/orgs', undefined, { name: 'x', slug: 'abc' }), 401, 'unauthenticated');
    isErr(await req('GET', '/api/orgs'), 401, 'unauthenticated');
  });
  it('400 on bad slug / name / body', async () => {
    const a = await mkUser(srv.baseUrl);
    for (const body of [{ name: 'x', slug: 'AB' }, { name: 'x', slug: 'ab' }, { name: '', slug: 'abc' }, { name: 'x' }, { name: 'x', slug: 'a'.repeat(41) }, { name: 'x', slug: 'abc_def' }, 'nope'])
      isErr(await req('POST', '/api/orgs', a.token, body), 400, 'validation_error');
    isErr(await req('POST', '/api/orgs', a.token, undefined), 400, 'validation_error');
  });
  it('409 slug_taken', async () => {
    const a = await mkUser(srv.baseUrl);
    const slug = uniqueSlug();
    await mkOrg(srv.baseUrl, a.token, { slug });
    isErr((await mkOrg(srv.baseUrl, a.token, { slug })).res, 409, 'slug_taken');
  });
  it('parallel create same slug: one 201, rest 409', async () => {
    const a = await mkUser(srv.baseUrl);
    const slug = uniqueSlug();
    const rs = await Promise.all(Array.from({ length: 6 }, () => mkOrg(srv.baseUrl, a.token, { slug })));
    expect(rs.filter((r) => r.res.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.res.status === 409)).toHaveLength(5);
  });
  it('GET org: member 200, non-member 404, unknown / malformed 404', async () => {
    const a = await mkUser(srv.baseUrl);
    const b = await mkUser(srv.baseUrl);
    const { org } = await mkOrg(srv.baseUrl, a.token);
    const ok = await req('GET', `/api/orgs/${org.id}`, a.token);
    expect(ok.status).toBe(200);
    expect(ok.body.org).toEqual(org);
    isErr(await req('GET', `/api/orgs/${org.id}`, b.token), 404, 'not_found');
    isErr(await req('GET', '/api/orgs/org_nope', a.token), 404, 'not_found');
  });
  it('list pagination: limit and cursor, oldest first, only own orgs', async () => {
    const a = await mkUser(srv.baseUrl);
    const b = await mkUser(srv.baseUrl);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await mkOrg(srv.baseUrl, a.token)).org.id);
    await mkOrg(srv.baseUrl, b.token);
    const p1 = await req('GET', '/api/orgs?limit=2', a.token);
    expect(p1.body.items.map((o: any) => o.id)).toEqual(ids.slice(0, 2));
    expect(p1.body.next_cursor).toBeTruthy();
    const p2 = await req('GET', `/api/orgs?limit=2&cursor=${p1.body.next_cursor}`, a.token);
    expect(p2.body.items.map((o: any) => o.id)).toEqual(ids.slice(2));
    expect(p2.body.next_cursor).toBeNull();
    isErr(await req('GET', '/api/orgs?limit=0', a.token), 400, 'validation_error');
    isErr(await req('GET', '/api/orgs?cursor=bogus', a.token), 400, 'validation_error');
  });
  it('same user in a role-bearing second org lists role per org', async () => {
    const a = await mkUser(srv.baseUrl);
    const b = await mkUser(srv.baseUrl);
    const { org } = await mkOrg(srv.baseUrl, a.token);
    await addMember(srv.baseUrl, a.token, org.id, b.email, 'staff');
    const l = await req('GET', '/api/orgs', b.token);
    expect(l.body.items).toHaveLength(1);
    expect(l.body.items[0].role).toBe('staff');
  });
});
